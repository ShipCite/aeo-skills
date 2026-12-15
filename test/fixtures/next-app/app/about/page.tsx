// No metadata of its own: the title and description come from the root layout, so they repeat the home page's.
export default function About() {
  return (
    <main>
      <h1>About Acme</h1>
      <p>Two people in Lisbon.</p>
      <a href="/pricing">click here</a>
      <a href="/page-that-does-not-exist">our history</a>
    </main>
  );
}
