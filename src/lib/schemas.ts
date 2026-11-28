import { z } from 'zod';

import { isValidCpf } from './cpf.js';

export const checkoutSchema = z.object({
  name: z.string().trim().min(3).max(120),
  email: z.email(),
  cpf: z.string().refine(isValidCpf, { message: 'CPF inválido' }),
  idempotency_key: z.uuid(),
});

export type CheckoutInput = z.infer<typeof checkoutSchema>;
