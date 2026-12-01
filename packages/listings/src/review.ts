import { withTx, type Db } from "@dexlane/db";
import { isSimulatedOrder } from "@dexlane/inventory";
import { DomainError } from "@dexlane/shared";
import { isChannel, simulationAdapter, type ChannelAdapters } from "./channels";
import { EBAY_MESSAGE_MAX_LENGTH } from "./ebay/adapter";

/** Longueur d'un message de demande d'avis : la limite d'eBay, la plus stricte des messageries de canal. */
export const REVIEW_MESSAGE_MAX_LENGTH = EBAY_MESSAGE_MAX_LENGTH;

/**
 * Envoie la demande d'avis à l'acheteur par la messagerie du canal (#201) et la note faite, dans la même opération :
 * la vente est d'abord marquée (verrou sur l'envoi), puis le message part ; s'il est refusé, rien n'est noté. Un second
 * appel, même simultané, trouve la demande faite et n'envoie rien. Une commande de simulation (« SIM-… ») n'écrit à
 * personne ; une vente directe n'a pas de messagerie : son message se copie.
 */
export async function sendReviewRequest(
  sql: Db, live: ChannelAdapters, input: { orderId: string; subject: string; message: string; actor: string },
): Promise<{ simulated: boolean }> {
  const body = input.message.trim();
  if (!body) throw new DomainError("REVIEW_MESSAGE_EMPTY", "le message de demande d'avis est vide");
  if (body.length > REVIEW_MESSAGE_MAX_LENGTH) {
    throw new DomainError("REVIEW_MESSAGE_TOO_LONG", `le message dépasse ${REVIEW_MESSAGE_MAX_LENGTH} caractères`, { max: REVIEW_MESSAGE_MAX_LENGTH });
  }
  const [order] = await sql<{ channel: string; externalId: string }[]>`select channel, external_id from orders where id = ${input.orderId}`;
  if (!order) throw new DomainError("ORDER_NOT_FOUND", "order not found");
  const channel = order.channel;
  if (!isChannel(channel)) throw new DomainError("REVIEW_NOT_SENDABLE", "une vente directe n'a pas de messagerie : copiez le message pour l'acheteur");
  const simulated = isSimulatedOrder(order.externalId);
  // Une vraie commande s'adresse au vrai canal, quel que soit son mode aujourd'hui : son acheteur existe.
  const adapter = simulated ? simulationAdapter(channel) : live[channel];
  if (!adapter) throw new DomainError("CHANNEL_NOT_CONFIGURED", `no connector is configured for ${channel}`);
  const messageBuyer = adapter.messageBuyer;
  if (!messageBuyer) throw new DomainError("REVIEW_NOT_SENDABLE", "ce canal ne permet pas d'écrire à l'acheteur : copiez le message");

  return withTx(sql, async (tx) => {
    const [shipment] = await tx<{ id: string; status: string; reviewRequestedAt: Date | null }[]>`
      select id, status, review_requested_at from shipments where order_id = ${input.orderId} order by created_at desc limit 1 for update`;
    if (!shipment) throw new DomainError("SHIPMENT_NOT_FOUND", "this order has no shipment");
    if (shipment.reviewRequestedAt) throw new DomainError("REVIEW_ALREADY_REQUESTED", "la demande d'avis a déjà été faite", { requestedAt: shipment.reviewRequestedAt });
    if (shipment.status !== "DELIVERED") throw new DomainError("NOT_DELIVERED", "the order must be delivered before asking for a review");
    await tx`update shipments set review_requested_at = now(), updated_at = now() where id = ${shipment.id}`;
    await messageBuyer({ orderExternalId: order.externalId, subject: input.subject, body });
    await tx`
      insert into audit_events (actor, action, entity, entity_id, after)
      values (${input.actor}, 'review_request_sent', 'shipment', ${shipment.id}, ${tx.json({ channel, simulated })})`;
    return { simulated };
  });
}
