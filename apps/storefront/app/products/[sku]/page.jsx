import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import Stock from "catalog/Stock";
import Order from "./order";
import Reserve from "./reserve";
export default async function Page({ params }) {
  await connection();
  const { sku } = await params;
  return (
    <main>
      <h1>Store pickup</h1>
      <Order />
      <Suspense fallback={<p>Checking inventory…</p>}>
        <Stock sku={sku}>
          <Reserve />
        </Stock>
      </Suspense>
      <Link prefetch={false} href="/">
        Back to storefront
      </Link>
    </main>
  );
}
