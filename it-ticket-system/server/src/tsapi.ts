import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
// Note: We now import answerFollowUp too
import { analyzeTicket, answerFollowUp } from './aiService';
import {
  assertEmailsAllowed,
  getPortalUrl,
  sendPasswordResetLink,
} from './resetMail';
import * as dotenv from 'dotenv';

dotenv.config();

const router = Router();
const prisma = new PrismaClient();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function normalizeEmail(s: string): string {
  return s.trim().toLowerCase();
}

// --- HELPER: Standardized Error Response ---
const handleError = (res: any, error: any, msg: string) => {
  console.error(msg, error);
  res.status(500).json({ error: msg });
};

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


// ==========================================
//  ACTION ROUTES
// ==========================================

// CREATE — requires fullName + userEmail (+ title); optional deliveryEmail, legacy username
router.post('/', async (req, res) => {
  try {
    const { title, description, fullName, userEmail, deliveryEmail, username } = req.body as Record<
      string,
      unknown
    >;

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
      },
    });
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

  try {
    const ticket = await prisma.ticket.findUnique({ where: { id } });
    if (!ticket) return res.status(404).json({ success: false, error: 'Not found' });

    const work = normalizeEmail(ticket.userEmail || '');
    if (!work || !EMAIL_RE.test(work)) {
      return res.status(400).json({ success: false, error: 'Ticket has no valid userEmail' });
    }

    const to = ticket.deliveryEmail?.trim()
      ? normalizeEmail(ticket.deliveryEmail)
      : work;
    if (!EMAIL_RE.test(to)) {
      return res.status(400).json({ success: false, error: 'Invalid deliveryEmail on ticket' });
    }

    assertEmailsAllowed(work, to);
    const resetUrl = getPortalUrl(portalOverride);

    await sendPasswordResetLink({
      toEmail: to,
      userName: (ticket.fullName || '').trim() || work,
      resetUrl,
    });

    const updated = await prisma.ticket.update({
      where: { id },
      data: { passwordResetSentAt: new Date(), passwordResetLastError: null },
    });

    res.json({ success: true, sentTo: to, resetUrl, ticket: updated });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    try {
      await prisma.ticket.update({
        where: { id },
        data: { passwordResetLastError: msg },
      });
    } catch {
      /* ignore */
    }
    res.status(400).json({ success: false, error: msg });
  }
});

// ANALYZE (Existing)
router.post('/:id/analyze', async (req, res) => {
  const { id } = req.params;
  try {
    const ticket = await prisma.ticket.findUnique({ where: { id: parseInt(id) }});
    if (!ticket) return res.status(404).json({ error: 'Not found' });

    await prisma.ticket.update({ where: { id: parseInt(id) }, data: { status: 'analyzing' }});
    
    const aiResponse = await analyzeTicket(ticket.title, ticket.description);
    
    // Logic: Simple -> proposed, Complex -> escalated
    let finalStatus = aiResponse.complexity === 'simple' ? 'solution-proposed' : 'escalated';

    const updated = await prisma.ticket.update({
      where: { id: parseInt(id) },
      data: {
        status: finalStatus,
        aiSolution: aiResponse.solution,
        aiAnalysis: aiResponse.analysis,
      }
    });
    res.json(updated);
  } catch (error) {
    // Reset on fail
    await prisma.ticket.update({ where: { id: parseInt(id) }, data: { status: 'open' }});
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

    // Call AI
    const answer = await answerFollowUp(ticket.title, ticket.aiSolution, question);

    const updated = await prisma.ticket.update({
      where: { id: parseInt(id) },
      data: { 
        aiFollowUpQuestion: question,
        aiFollowUpAnswer: answer
      }
    });
    res.json(updated);
  } catch (error) { handleError(res, error, 'Follow-up failed'); }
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