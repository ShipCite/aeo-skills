import type { MetadataRoute } from "next";
import { POSTS } from "../lib/posts";
import { abs } from "../lib/site";

export default function sitemap(): MetadataRoute.Sitemap {
  const pages = ["/", "/pricing", "/blog", "/dashboard", "/old-page"];
  return [
    ...pages.map((path) => ({ url: abs(path), lastModified: new Date("2026-05-01") })),
    ...POSTS.map((post) => ({ url: abs(`/blog/${post.slug}`), lastModified: new Date(post.published) })),
  ];
}
