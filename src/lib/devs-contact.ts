import { contactAddress } from "../../shared/contact-address";
import { isOwnerOrAdmin, type SessionState } from "./session";

export interface DevsContactFacts {
  session: SessionState | null;
  profileEmail: string | undefined;
  team: boolean;
  reports: boolean;
}

/** What the store alone decides: false means no one is asked, whoever the session is. */
export function mayAskDevsEmail({ profileEmail, team, reports }: Omit<DevsContactFacts, "session">): boolean {
  return reports && !team && !contactAddress(profileEmail);
}

export function asksDevsEmail({ session, ...facts }: DevsContactFacts): boolean {
  if (!mayAskDevsEmail(facts) || !isOwnerOrAdmin(session)) return false;
  return session?.kind !== "session" || !contactAddress(session.email);
}
