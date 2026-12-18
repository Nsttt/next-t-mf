import Link from "next/link";
import Shop from "./shop";
export default function Home() {
  return (
    <main>
      <h1>Field Supply</h1>
      <Shop />
      <Link prefetch={false} href="/products/mug">
        Check pickup
      </Link>
    </main>
  );
}
