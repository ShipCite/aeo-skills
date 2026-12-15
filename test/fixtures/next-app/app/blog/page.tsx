import Link from "next/link";
import { POSTS } from "../../lib/posts";

export const metadata = {
  title: "Blog",
  description: "Guides on invoicing, late payments and bookkeeping for freelancers, written by the people who build Acme.",
  alternates: { canonical: "/blog" },
};

export default function Blog() {
  return (
    <main>
      <h1>Blog</h1>
      <ul>
        {POSTS.map((post) => (
          <li key={post.slug}>
            <Link href={`/blog/${post.slug}`}>{post.title}</Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
