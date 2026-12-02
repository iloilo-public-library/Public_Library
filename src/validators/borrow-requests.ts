import { z } from "zod";
import { isIsoDate } from "@/lib/circulation/rules";
import { positiveIntSchema } from "@/validators/common";

const isoDateSchema = z
  .string()
  .trim()
  .refine((val) => isIsoDate(val), "Date must be a valid YYYY-MM-DD value.");

export const borrowRequestIdParamSchema = positiveIntSchema;

export const createBorrowRequestSchema = z
  .object({
    book_id: positiveIntSchema,
    requested_return_date: isoDateSchema,
    notes: z
      .string()
      .trim()
      .max(500, "Notes must be 500 characters or fewer.")
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
  })
  .strict();

export type CreateBorrowRequestInput = z.infer<typeof createBorrowRequestSchema>;

export const cancelBorrowRequestSchema = z
  .object({
    action: z.literal("cancel").optional(),
  })
  .strict();

export const staffBorrowRequestsQuerySchema = z
  .object({
    status: z
      .enum(["pending", "approved", "rejected", "cancelled", "all"])
      .optional()
      .default("pending"),
    q: z.string().trim().max(120).optional().default(""),
    limit: z.coerce.number().int().min(1).max(200).optional().default(100),
  })
  .strict();

export type StaffBorrowRequestsQueryInput = z.infer<typeof staffBorrowRequestsQuerySchema>;

export const approveBorrowRequestSchema = z
  .object({
    copy_id: z
      .union([positiveIntSchema, z.null()])
      .optional()
      .transform((val) => (val === undefined ? null : val)),
    date_return: isoDateSchema.optional(),
    admin_note: z
      .string()
      .trim()
      .max(500, "Admin note must be 500 characters or fewer.")
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
  })
  .strict();

export type ApproveBorrowRequestInput = z.infer<typeof approveBorrowRequestSchema>;

export const rejectBorrowRequestSchema = z
  .object({
    admin_note: z
      .string()
      .trim()
      .min(3, "Please provide a reason for rejecting this borrow request (at least 3 characters).")
      .max(500, "Rejection reason must be 500 characters or fewer."),
  })
  .strict();

export type RejectBorrowRequestInput = z.infer<typeof rejectBorrowRequestSchema>;
