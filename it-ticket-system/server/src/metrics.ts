import type { PrismaClient } from "@prisma/client";

/** Publication-friendly events: no raw email bodies; optional ticketId for joins. */
export async function recordEvent(
  prisma: PrismaClient,
  input: {
    eventType: string;
    ticketId?: number | null;
    payload?: Record<string, unknown>;
  }
): Promise<void> {
  try {
    await prisma.analyticsEvent.create({
      data: {
        eventType: input.eventType,
        ticketId: input.ticketId ?? null,
        payload:
          input.payload !== undefined
            ? JSON.stringify(input.payload)
            : undefined,
      },
    });
  } catch (e) {
    console.error("[metrics] recordEvent failed:", e);
  }
}
