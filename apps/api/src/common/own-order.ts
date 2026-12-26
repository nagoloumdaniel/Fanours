import { ApiError } from './errors.js';

/** L'équipe ne traite pas sa propre commande, ni son retour ni son litige. */
export function assertNotOwn(actorId: string, buyerId: string): void {
  if (actorId === buyerId) throw new ApiError('self_approval_forbidden');
}
