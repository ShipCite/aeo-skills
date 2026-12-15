// No metadata of its own: the title and description come from the root layout, so they repeat the home page's.
export default function About() {
  return (
    <main>
      <h1>About Acme</h1>
      <p>Three people in Lisbon.</p>
      <a href="/pricing">click here</a>
    </main>
  );
}
