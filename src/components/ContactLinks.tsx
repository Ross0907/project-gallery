import { Github, Linkedin, Mail, Phone } from "lucide-react";

export const CONTACT = {
  github: "https://github.com/Ross0907",
  linkedin: "https://www.linkedin.com/in/roshan-tripathy-020386372/",
  email: "roshantripathy2006@gmail.com",
  phone: "+91 8296427744",
};

const LINKS = [
  { label: "GitHub", text: "Ross0907", href: CONTACT.github, icon: Github, external: true },
  { label: "LinkedIn", text: "LinkedIn", href: CONTACT.linkedin, icon: Linkedin, external: true },
  { label: "Email", text: CONTACT.email, href: `mailto:${CONTACT.email}`, icon: Mail, external: false },
  { label: "Phone", text: CONTACT.phone, href: `tel:${CONTACT.phone.replace(/\s+/g, "")}`, icon: Phone, external: false },
];

export default function ContactLinks({ className = "" }: { className?: string }) {
  return (
    <ul className={`flex flex-wrap items-center gap-2 ${className}`} aria-label="Contact">
      {LINKS.map(({ label, text, href, icon: Icon, external }) => (
        <li key={label}>
          <a
            href={href}
            {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/60 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
            title={label}
          >
            <Icon className="h-3.5 w-3.5" />
            <span>{text}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}
