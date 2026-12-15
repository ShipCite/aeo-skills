export type Post = { slug: string; title: string; description: string; published: string };

export const POSTS: Post[] = [
  {
    slug: "how-to-write-an-invoice",
    title: "How to write an invoice",
    description: "What an invoice has to say, in the order a client reads it, with the lines that get it paid on time.",
    published: "2026-03-02",
  },
  {
    slug: "late-payment-fees",
    title: "Late payment fees",
    description: "When a late fee is allowed, how much freelancers usually charge, and how to word it on the invoice.",
    published: "2026-04-11",
  },
];

export const postBySlug = (slug: string) => POSTS.find((p) => p.slug === slug);
