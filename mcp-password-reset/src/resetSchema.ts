import { z } from "zod";

export const ResetPasswordSchema = z.object({
  userName: z.string().min(1).describe("Full name of the user (e.g. 'Jane Smith')"),

  userEmail: z
    .string()
    .email()
    .describe("The user's Microsoft 365 / Azure AD email address (e.g. jane@contoso.com)"),

  deliveryEmail: z
    .string()
    .email()
    .optional()
    .describe(
      "Optional: personal or alternate email to receive the reset link. " +
        "Defaults to the user's work email."
    ),

  tenantSsprUrl: z
    .string()
    .url()
    .optional()
    .describe("Optional: custom SSPR URL for your tenant. Defaults to https://aka.ms/sspr"),

  universityPortalUrl: z
    .string()
    .url()
    .optional()
    .describe(
      "Optional: your school's IT / help page URL. The tool will try to reach Microsoft's sign-in or SSPR from there."
    ),

  deliveryPhone: z
    .string()
    .min(10)
    .optional()
    .describe(
      "Optional: mobile number in E.164 format (e.g. +1...). Sends the reset link by SMS via Twilio in addition to email."
    ),
});

export type ResetPasswordInput = z.infer<typeof ResetPasswordSchema>;
