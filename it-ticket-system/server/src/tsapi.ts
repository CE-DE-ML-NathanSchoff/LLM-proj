import './env';
import {
  AuthenticationError,
  BadRequestError,
  NotFoundError,
} from '@anthropic-ai/sdk';
import { Router } from 'express';
import { PrismaClient, type Ticket } from '@prisma/client';
// Note: We now import answerFollowUp too
import { analyzeTicket, answerFollowUp } from './aiService';
import { retrieveRagChunksForQuery } from './ragBridge';
import { recordEvent } from './metrics';
import { loadMcpDelivery } from './loadMcpDelivery';
import { callPasswordResetMcp, useMcpPasswordHttp } from './mcpHttpClient';

const router = Router();
const prisma = new PrismaClient();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(s: string): string {
  return s.trim().toLowerCase();
}

type SsprSendResult =
  | { ok: true; sentTo: string; resetUrl: string; ticket: Ticket }
  | { ok: false; error: string };

/**
 * Sends the SSPR link using the same pipeline as the MCP `reset_password` tool
 * (`mcp-password-reset/deliver`). Requires matching env: SMTP_*, RESET_*,
 * optional RESET_LINK_ONLY + RESET_DEFAULT_PORTAL_URL, Playwright when not link-only.
 */
async function trySendSsprEmail(
  ticketId: number,
  portalOverride?: string
): Promise<SsprSendResult> {
  try {
    const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) return { ok: false, error: 'Not found' };

    const work = normalizeEmail(ticket.userEmail || '');
    if (!work || !EMAIL_RE.test(work)) {
      return { ok: false, error: 'Ticket has no valid userEmail' };
    }

    const to = ticket.deliveryEmail?.trim()
      ? normalizeEmail(ticket.deliveryEmail)
      : work;
    if (!EMAIL_RE.test(to)) {
      return { ok: false, error: 'Invalid deliveryEmail on ticket' };
    }

    const m = await loadMcpDelivery();
    const parsed = m.ResetPasswordSchema.safeParse({
      userName: (ticket.fullName || '').trim() || work,
      userEmail: work,
      ...(to !== work ? { deliveryEmail: to } : {}),
      ...(portalOverride?.trim() ? { tenantSsprUrl: portalOverride.trim() } : {}),
    });
    if (!parsed.success) {
      return { ok: false, error: parsed.error.message };
    }

    let outcome: unknown;
    /** Where delivery actually ran (MCP HTTP is preferred when enabled; local = in-process or fallback). */
    let ssprDeliveryChannel: 'mcp-http' | 'local' = 'local';

    if (useMcpPasswordHttp()) {
      try {
        outcome = await callPasswordResetMcp(parsed.data as Record<string, unknown>);
        ssprDeliveryChannel = 'mcp-http';
      } catch (httpErr) {
        console.warn(
          '[tsapi] MCP password HTTP call failed; falling back to local delivery:',
          httpErr
        );
        outcome = await m.deliverPasswordReset(parsed.data);
        ssprDeliveryChannel = 'local';
      }
    } else {
      outcome = await m.deliverPasswordReset(parsed.data);
      ssprDeliveryChannel = 'local';
    }

    if (outcome && (outcome as { success?: boolean }).success) {
      const ok = outcome as {
        partial?: boolean;
        deliveryEmail: string;
        resetUrl: string;
      };
      const updated = await prisma.ticket.update({
        where: { id: ticketId },
        data: { passwordResetSentAt: new Date(), passwordResetLastError: null },
      });
      await recordEvent(prisma, {
        eventType: 'sspr.email_sent',
        ticketId,
        payload: {
          deliveryChannel: ssprDeliveryChannel,
          mcpHttpConfigured: useMcpPasswordHttp(),
          httpFallback:
            useMcpPasswordHttp() && ssprDeliveryChannel === 'local' ? true : false,
          partial: Boolean(ok.partial),
        },
      });
      return {
        ok: true,
        sentTo: ok.deliveryEmail,
        resetUrl: ok.resetUrl,
        ticket: updated,
      };
    }

    const fail = outcome as { error?: string; hint?: string; note?: string; phase?: string };
    const msg = [
      fail.error,
      fail.hint,
      fail.note,
    ]
      .filter(Boolean)
      .join(' — ');
    try {
      await prisma.ticket.update({
        where: { id: ticketId },
        data: { passwordResetLastError: msg.slice(0, 2000) },
      });
    } catch {
      /* ignore */
    }
    await recordEvent(prisma, {
      eventType: 'sspr.email_failed',
      ticketId,
      payload: {
        error: msg.slice(0, 500),
        deliveryChannel: ssprDeliveryChannel,
        mcpHttpConfigured: useMcpPasswordHttp(),
        phase: fail.phase ?? null,
      },
    });
    return { ok: false, error: msg };
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    try {
      await prisma.ticket.update({
        where: { id: ticketId },
        data: { passwordResetLastError: msg },
      });
    } catch {
      /* ignore */
    }
    await recordEvent(prisma, {
      eventType: 'sspr.email_failed',
      ticketId,
      payload: { error: msg.slice(0, 500) },
    });
    return { ok: false, error: msg };
  }
}

// --- HELPER: Standardized Error Response ---
const handleError = (res: any, error: any, msg: string) => {
  console.error(msg, error);
  res.status(500).json({ error: msg });
};

/** Anthropic 400 often means insufficient credits — surface clearly for the UI. */
function tryAnthropicBillingError(
  res: any,
  error: unknown
): boolean {
  if (error instanceof BadRequestError) {
    const text = `${error.message} ${JSON.stringify((error as { error?: { error?: { message?: string } } }).error ?? "")}`;
    if (/credit|balance|billing|Plans/i.test(text)) {
      res.status(402).json({
        error:
          'Anthropic API: no credits or billing required. Open https://console.anthropic.com/settings/plans → add credits or a payment method, then try Analyze again.',
      });
      return true;
    }
  }
  return false;
}

// ==========================================
//  GET ROUTES (Now with Username Filtering)
// ==========================================

// GET /current (Supports ?userEmail= or legacy ?username=)
router.get('/current', async (req, res) => {
  const identity = req.query.userEmail || req.query.username;
  try {
    const whereClause: any = {
      status: { in: ['open', 'analyzing', 'solution-proposed'] }
    };

    if (identity) {
      const id = String(identity);
      whereClause.OR = [{ userEmail: id }, { username: id }];
    }

    const currentTickets = await prisma.ticket.findMany({
      where: whereClause,
      orderBy: { createdAt: 'desc' }
    });
    res.json(currentTickets); 
  } catch (error) { handleError(res, error, 'Fetch current failed'); }
});

// GET /completed (Supports ?userEmail= or legacy ?username=)
router.get('/completed', async (req, res) => {
  const identity = req.query.userEmail || req.query.username;
  try {
    const whereClause: any = { status: 'completed' };
    if (identity) {
      const id = String(identity);
      whereClause.OR = [{ userEmail: id }, { username: id }];
    }

    const tickets = await prisma.ticket.findMany({
      where: whereClause,
      orderBy: { createdAt: 'desc' }
    });
    res.json(tickets);
  } catch (error) { handleError(res, error, 'Fetch completed failed'); }
});

// GET /escalated (ADMIN ONLY - usually no username filter needed, but optional)
router.get('/escalated', async (req, res) => {
  try {
    const tickets = await prisma.ticket.findMany({
      where: { status: 'escalated' },
      orderBy: { createdAt: 'desc' }
    });
    res.json(tickets);
  } catch (error) { handleError(res, error, 'Fetch escalated failed'); }
});

// GET /deleted (ADMIN ONLY - Trash bin)
router.get('/deleted', async (req, res) => {
  try {
    const tickets = await prisma.ticket.findMany({
      where: { status: 'deleted' },
      orderBy: { createdAt: 'desc' }
    });
    res.json(tickets);
  } catch (error) { handleError(res, error, 'Fetch deleted failed'); }
});

// GET /metrics/summary — aggregate AnalyticsEvent counts (last N days, default 7)
router.get('/metrics/summary', async (req, res) => {
  try {
    const days = Math.min(90, Math.max(1, parseInt(String(req.query.days || '7'), 10) || 7));
    const since = new Date(Date.now() - days * 86400000);
    const [byType, total] = await Promise.all([
      prisma.analyticsEvent.groupBy({
        by: ['eventType'],
        where: { createdAt: { gte: since } },
        _count: { id: true },
      }),
      prisma.analyticsEvent.count({ where: { createdAt: { gte: since } } }),
    ]);
    res.json({
      windowDays: days,
      since: since.toISOString(),
      total,
      byEventType: byType.map((r) => ({ eventType: r.eventType, count: r._count.id })),
    });
  } catch (error) {
    handleError(res, error, 'Metrics summary failed');
  }
});


// ==========================================
//  ACTION ROUTES
// ==========================================

// CREATE — requires fullName + userEmail (+ title); optional deliveryEmail, legacy username, issueCategory
router.post('/', async (req, res) => {
  try {
    const { title, description, fullName, userEmail, deliveryEmail, username, issueCategory } =
      req.body as Record<string, unknown>;

    const rawCat =
      typeof issueCategory === 'string' ? issueCategory.trim().toLowerCase() : '';
    const isPasswordResetFlow = rawCat === 'password_reset';

    if (!title || typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ error: 'Title required' });
    }
    if (!fullName || typeof fullName !== 'string' || !fullName.trim()) {
      return res.status(400).json({ error: 'fullName required' });
    }
    if (!userEmail || typeof userEmail !== 'string' || !userEmail.trim()) {
      return res.status(400).json({ error: 'userEmail required' });
    }

    const emailNorm = normalizeEmail(userEmail);
    if (!EMAIL_RE.test(emailNorm)) {
      return res.status(400).json({ error: 'Invalid userEmail' });
    }

    let delivery: string | null = null;
    if (deliveryEmail != null && String(deliveryEmail).trim()) {
      const d = normalizeEmail(String(deliveryEmail));
      if (!EMAIL_RE.test(d)) {
        return res.status(400).json({ error: 'Invalid deliveryEmail' });
      }
      delivery = d;
    }

    const handle =
      typeof username === 'string' && username.trim() ? username.trim() : emailNorm;

    const newTicket = await prisma.ticket.create({
      data: {
        title: title.trim(),
        description: typeof description === 'string' ? description.trim() || null : null,
        status: 'open',
        fullName: fullName.trim(),
        userEmail: emailNorm,
        deliveryEmail: delivery,
        username: handle,
        ...(isPasswordResetFlow
          ? {
              issueCategory: 'password_reset',
              routingIntent: 'password_reset',
            }
          : {}),
      },
    });
    await recordEvent(prisma, {
      eventType: 'ticket.created',
      ticketId: newTicket.id,
      payload: {
        hasDeliveryEmail: Boolean(delivery),
        issueCategory: isPasswordResetFlow ? 'password_reset' : null,
      },
    });

    if (isPasswordResetFlow) {
      const sspr = await trySendSsprEmail(newTicket.id);
      const fresh = await prisma.ticket.findUnique({ where: { id: newTicket.id } });
      return res.json({
        ...fresh!,
        ssprEmail: sspr.ok
          ? { sent: true, sentTo: sspr.sentTo, resetUrl: sspr.resetUrl }
          : { sent: false, error: sspr.error },
      });
    }

    res.json(newTicket);
  } catch (error) {
    handleError(res, error, 'Create failed');
  }
});

// POST /:id/send-password-reset — email Microsoft SSPR portal link (ticket userEmail / deliveryEmail)
router.post('/:id/send-password-reset', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ success: false, error: 'Invalid ticket id' });
  }

  const portalOverride =
    typeof (req.body as { portalUrl?: unknown })?.portalUrl === 'string'
      ? String((req.body as { portalUrl: string }).portalUrl)
      : undefined;

  const result = await trySendSsprEmail(id, portalOverride);
  if (result.ok) {
    return res.json({
      success: true,
      sentTo: result.sentTo,
      resetUrl: result.resetUrl,
      ticket: result.ticket,
    });
  }
  if (result.error === 'Not found') {
    return res.status(404).json({ success: false, error: 'Not found' });
  }
  return res.status(400).json({ success: false, error: result.error });
});

// ANALYZE — AI classifies routingIntent; password_reset routes to SSPR-oriented messaging or escalation
router.post('/:id/analyze', async (req, res) => {
  const { id } = req.params;
  const ticketId = parseInt(id, 10);
  try {
    const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!ticket) return res.status(404).json({ error: 'Not found' });

    await prisma.ticket.update({ where: { id: ticketId }, data: { status: 'analyzing' } });

    const ragQuery = [ticket.title, ticket.description || '']
      .filter((s) => String(s).trim())
      .join('\n');
    let ragChunks = await retrieveRagChunksForQuery(ragQuery);
    if (
      ticket.issueCategory === 'password_reset' &&
      process.env.TICKET_RAG_ON_PASSWORD_TICKET?.trim() !== '1'
    ) {
      ragChunks = undefined;
    }

    const aiResponse = await analyzeTicket(
      ticket.title,
      ticket.description,
      ragChunks
    );
    const intent = aiResponse.routingIntent;

    let finalStatus: string;
    let aiSolutionOut = aiResponse.solution;
    let aiAnalysisOut = aiResponse.analysis;

    if (intent === 'password_reset') {
      const mailed = Boolean(ticket.passwordResetSentAt);
      const ssprHint = mailed
        ? 'If you opened this ticket as a password-reset request, check your email for the self-service link. '
        : 'If you did not receive an email, ask IT to send the link from the admin console (EMAIL SSPR LINK). ';
      if (aiResponse.complexity === 'simple') {
        finalStatus = 'solution-proposed';
        aiSolutionOut =
          `[Password reset — auto-routed] ${ssprHint}` + aiResponse.solution;
        aiAnalysisOut =
          (aiResponse.analysis ? aiResponse.analysis + '\n\n' : '') +
          '(Intent: password_reset, simple — SSPR link email is the preferred fix when policy allows.)';
      } else {
        finalStatus = 'escalated';
        aiAnalysisOut =
          (aiResponse.analysis ? aiResponse.analysis + '\n\n' : '') +
          '(Intent: password_reset, complex — escalated for human review; SSPR may still apply.)';
      }
    } else {
      finalStatus = aiResponse.complexity === 'simple' ? 'solution-proposed' : 'escalated';
    }

    const updated = await prisma.ticket.update({
      where: { id: ticketId },
      data: {
        status: finalStatus,
        routingIntent: intent,
        aiSolution: aiSolutionOut,
        aiAnalysis: aiAnalysisOut,
      },
    });

    await recordEvent(prisma, {
      eventType: 'ticket.analyzed',
      ticketId,
      payload: {
        routingIntent: intent,
        complexity: aiResponse.complexity,
        finalStatus,
        ragChunksUsed: ragChunks?.length ?? 0,
      },
    });

    res.json(updated);
  } catch (error) {
    await prisma.ticket.update({ where: { id: ticketId }, data: { status: 'open' } });
    if (error instanceof AuthenticationError) {
      return res.status(401).json({
        error:
          'Anthropic API key rejected (401). Create a new key at https://console.anthropic.com/ → set ANTHROPIC_API_KEY in server/.env (sk-ant-…, no quotes, no spaces). Restart nodemon.',
      });
    }
    if (error instanceof NotFoundError) {
      const msg = String((error as Error).message || '');
      if (/model:/i.test(msg)) {
        return res.status(400).json({
          error:
            'Anthropic model not found (404). Set ANTHROPIC_MODEL in server/.env to an id from https://docs.anthropic.com/en/docs/about-claude/models (try claude-haiku-4-5 or claude-sonnet-4-6).',
        });
      }
    }
    if (tryAnthropicBillingError(res, error)) return;
    handleError(res, error, 'Analyze failed');
  }
});

// NEW: FOLLOW-UP QUESTION (One time only)
router.post('/:id/followup', async (req, res) => {
  const { id } = req.params;
  const { question } = req.body;

  try {
    const ticket = await prisma.ticket.findUnique({ where: { id: parseInt(id) }});
    
    if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
    if (!ticket.aiSolution) return res.status(400).json({ error: 'Ticket has no AI solution yet' });
    if (ticket.aiFollowUpAnswer) return res.status(400).json({ error: 'Follow-up already used' });

    const ragQuery = [ticket.title, question, ticket.aiSolution || '']
      .filter((s) => String(s).trim())
      .join('\n');
    let ragChunks = await retrieveRagChunksForQuery(ragQuery);
    if (
      ticket.issueCategory === 'password_reset' &&
      process.env.TICKET_RAG_ON_PASSWORD_TICKET?.trim() !== '1'
    ) {
      ragChunks = undefined;
    }

    const answer = await answerFollowUp(
      ticket.title,
      ticket.aiSolution,
      question,
      ragChunks
    );

    const updated = await prisma.ticket.update({
      where: { id: parseInt(id) },
      data: { 
        aiFollowUpQuestion: question,
        aiFollowUpAnswer: answer
      }
    });
    res.json(updated);
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return res.status(401).json({
        error:
          'Anthropic API key rejected (401). Update ANTHROPIC_API_KEY in server/.env and restart.',
      });
    }
    if (error instanceof NotFoundError && /model:/i.test(String((error as Error).message))) {
      return res.status(400).json({
        error:
          'Anthropic model not found — set ANTHROPIC_MODEL in server/.env (e.g. claude-haiku-4-5-20251001). See Anthropic models docs.',
      });
    }
    if (tryAnthropicBillingError(res, error)) return;
    handleError(res, error, 'Follow-up failed');
  }
});

// NEW: ESCALATE (User pushes to human)
router.put('/:id/escalate', async (req, res) => {
  const { id } = req.params;
  try {
    const updated = await prisma.ticket.update({
      where: { id: parseInt(id) },
      data: { status: 'escalated' }
    });
    res.json(updated);
  } catch (error) { handleError(res, error, 'Escalation failed'); }
});

// NEW: SOFT DELETE (User delete)
router.delete('/:id', async (req, res) => {
  const { id } = req.params;
  try {
    // Instead of prisma.ticket.delete, we update status
    const updated = await prisma.ticket.update({
      where: { id: parseInt(id) },
      data: { status: 'deleted' }
    });
    res.json(updated);
  } catch (error) { handleError(res, error, 'Delete failed'); }
});

// MARK COMPLETE
router.put('/:id/complete', async (req, res) => {
  const { id } = req.params;
  try {
    const updated = await prisma.ticket.update({
      where: { id: parseInt(id) },
      data: { status: 'completed' }
    });
    res.json(updated);
  } catch (error) { handleError(res, error, 'Complete failed'); }
});

// REOPEN
router.put('/:id/reopen', async (req, res) => {
  const { id } = req.params;
  try {
    const updated = await prisma.ticket.update({
      where: { id: parseInt(id) },
      data: { status: 'open' }
    });
    res.json(updated);
  } catch (error) { handleError(res, error, 'Reopen failed'); }
});

export default router;