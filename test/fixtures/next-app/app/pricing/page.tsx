import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Pricing",
  description: "One plan at 12 dollars a month: unlimited invoices, reminders and a client portal. Cancel any time.",
  alternates: { canonical: "/pricing" },
};

export default function Pricing() {
  return (
    <main>
      <h1>Pricing</h1>
      <p>One plan, 12 dollars a month.</p>
    </main>
  );
}
