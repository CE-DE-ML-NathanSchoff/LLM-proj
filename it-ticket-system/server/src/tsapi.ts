import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
// Note: We now import answerFollowUp too
import { analyzeTicket, answerFollowUp } from './aiService'; 
import * as dotenv from 'dotenv';

dotenv.config();

const router = Router();
const prisma = new PrismaClient();

// --- HELPER: Standardized Error Response ---
const handleError = (res: any, error: any, msg: string) => {
  console.error(msg, error);
  res.status(500).json({ error: msg });
};

// ==========================================
//  GET ROUTES (Now with Username Filtering)
// ==========================================

// GET /current (Supports ?username=Nathan)
router.get('/current', async (req, res) => {
  const { username } = req.query; // Check if a username was sent
  try {
    const whereClause: any = {
      status: { in: ['open', 'analyzing', 'solution-proposed'] }
    };
    
    // If username is provided, only show THAT user's tickets
    if (username) {
      whereClause.username = String(username);
    }

    const currentTickets = await prisma.ticket.findMany({
      where: whereClause,
      orderBy: { createdAt: 'desc' }
    });
    res.json(currentTickets); 
  } catch (error) { handleError(res, error, 'Fetch current failed'); }
});

// GET /completed (Supports ?username=Nathan)
router.get('/completed', async (req, res) => {
  const { username } = req.query;
  try {
    const whereClause: any = { status: 'completed' };
    if (username) whereClause.username = String(username);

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

// CREATE (Now accepts username)
router.post('/', async (req, res) => {
  try {
    const { title, description, username } = req.body; // Get username
    if (!title) return res.status(400).json({ error: 'Title required' });

    const newTicket = await prisma.ticket.create({
      data: { 
        title, 
        description, 
        status: 'open',
        username: username || 'Anonymous' // Default if missing
      },
    });
    res.json(newTicket);
  } catch (error) { handleError(res, error, 'Create failed'); }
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