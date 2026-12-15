import Link from "next/link";

export const metadata = { alternates: { canonical: "/" } };

export default function Home() {
  return (
    <main>
      <h1>Invoices that get paid</h1>
      <p>Acme writes the invoice, sends it and reminds the client until it is paid.</p>
      <Link href="/features">See the features</Link>
      <Link href="/about">About</Link>
    </main>
  );
}
