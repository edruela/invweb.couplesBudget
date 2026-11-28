import type { ComponentProps, ReactNode } from "react";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-partner-a";

export const buttonClass = {
  primary: `inline-flex min-h-11 items-center justify-center rounded-lg bg-partner-a px-4 font-semibold text-white hover:bg-partner-a-dark disabled:opacity-60 ${focus}`,
  secondary: `inline-flex min-h-11 items-center justify-center rounded-lg border border-[#CBD2DB] bg-white px-4 font-semibold text-ink hover:bg-canvas disabled:opacity-60 ${focus}`,
  link: `inline-flex min-h-11 items-center font-semibold text-partner-a underline hover:text-partner-a-dark ${focus}`,
};

export const inputClass = `min-h-11 w-full rounded-lg border border-[#CBD2DB] bg-white px-3 text-base text-ink ${focus}`;

export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-semibold">
        {label}
      </label>
      {children}
      {hint && <p className="text-sm text-muted">{hint}</p>}
    </div>
  );
}

export function Card({ className = "", ...props }: ComponentProps<"section">) {
  return (
    <section
      className={`rounded-2xl border border-line bg-white p-6 ${className}`.trim()}
      {...props}
    />
  );
}

export function SectionTitle({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h2 id={id} className="text-sm font-semibold tracking-[0.06em] text-muted uppercase">
      {children}
    </h2>
  );
}

export function Avatar({ name, slot }: { name: string; slot: "A" | "B" }) {
  return (
    <span
      aria-hidden="true"
      className={`flex size-11 flex-none items-center justify-center rounded-full font-bold text-white ${
        slot === "A" ? "bg-partner-a" : "bg-partner-b"
      }`}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}
