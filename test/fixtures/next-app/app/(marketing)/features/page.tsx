export const metadata = {
  title: "Features",
  description: "Recurring invoices, automatic reminders, a client portal and exports your accountant can open.",
  alternates: { canonical: "/features" },
};

export default function Features() {
  return (
    <main>
      <h1>Features</h1>
      <img src="/screens/reminders.png" />
      <p>
        Reminders go out on the days you choose. <a href="/pricng">See what it costs</a>.
      </p>
    </main>
  );
}
