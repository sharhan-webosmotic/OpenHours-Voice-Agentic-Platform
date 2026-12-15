/**
 * What the voice agent may name to a caller unprompted (D-039).
 *
 * A service with "Mention to callers" off, such as Panchakarma, is booked only when the caller
 * names it, so it is never in a list the agent reads out. A doctor who offers only such services
 * would give it away by name, so they are left out of the agent's doctor lists too. Both the tool
 * replies and the rendered prompt read this one rule, so they cannot disagree.
 */

type ListableService = {
  readonly id: string;
  readonly visitRule: string | null;
  readonly offeredToCallers: boolean;
};

/**
 * A consultation is never kept off the lists: the agent offers every consultation as one choice,
 * and which tier a caller gets is the server's decision (D-035), not something to hide.
 */
export const serviceKeptOffLists = (service: ListableService): boolean =>
  service.visitRule === null && !service.offeredToCallers;

/**
 * `services` must be the services the agent can book (active and bookable), so a link to one the
 * clinic switched off neither hides nor reveals the doctor. A doctor linked to none offers every
 * service (`null`), so they are never kept off.
 */
export const doctorKeptOffLists = (
  doctor: { readonly serviceIds: readonly string[] | null },
  services: readonly ListableService[],
): boolean => {
  const linked = doctor.serviceIds;
  if (linked === null) {
    return false;
  }
  const offered = services.filter((service) => linked.includes(service.id));
  return offered.some(serviceKeptOffLists) && offered.every(serviceKeptOffLists);
};
