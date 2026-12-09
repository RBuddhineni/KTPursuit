// Editable networking message templates. They ask for a conversation or advice — never a
// referral — and nothing is ever sent automatically: the student copies or opens it themselves.
import type { Connection } from "@/lib/directory/types";
import type { Profile } from "@/lib/schemas";

export type TemplateId = "advice" | "experience";

export const TEMPLATES: { id: TemplateId; label: string }[] = [
  { id: "advice", label: "Ask for advice" },
  { id: "experience", label: "Ask about their experience" },
];

type Role = Connection["roles"][number] | undefined;

function roleClause(role: Role, company: string) {
  if (!role) return `have a connection to ${company}`;
  const title = role.role ? ` as ${/^[aeiou]/i.test(role.role) ? "an" : "a"} ${role.role}` : "";
  if (role.category === "current") return role.isInternship ? `are interning at ${company}${title}` : `work at ${company}${title}`;
  if (role.category === "incoming") return `are joining ${company}${title}`;
  return role.isInternship ? `interned at ${company}${title}` : `worked at ${company}${title}`;
}

export function draftMessage(opts: {
  template: TemplateId;
  person: Pick<Connection, "name">;
  role: Role;
  company: string;
  jobTitle: string;
  profile?: Profile;
}): string {
  const first = opts.person.name.split(" ")[0];
  const me = opts.profile?.name || "a KTP member";
  const major = opts.profile?.major ? `, studying ${opts.profile.major}` : "";
  const intro = `Hi ${first},\n\nI'm ${me}${major} and a member of Kappa Theta Pi at Michigan. I saw in the KTP directory that you ${roleClause(opts.role, opts.company)}.`;
  const body =
    opts.template === "advice"
      ? `I'm interested in the ${opts.jobTitle} role at ${opts.company}. Would you be open to a quick 15-minute chat sometime? I'd love any advice on preparing for the process.`
      : `I'd love to hear what your experience at ${opts.company} has been like, and what you wish you'd known when you were applying. Would you have 15 minutes for a call in the next few weeks?`;
  return `${intro}\n\n${body}\n\nThanks so much,\n${opts.profile?.name ?? ""}`.trim();
}
