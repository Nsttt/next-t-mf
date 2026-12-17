import Pickup from "./pickup";
import "server-only";
import { headers, cookies } from "next/headers";

export async function inventory(sku) {
  const store = (await headers()).get("x-store") || "Madrid";
  const reserved = Number((await cookies()).get("reserved")?.value || 0);
  return {
    sku,
    store,
    available: Number(process.env.CATALOG_STOCK || 7) - reserved,
  };
}

export default async function Stock({ sku, children }) {
  const { store, available } = await inventory(sku);
  await new Promise((resolve) => setTimeout(resolve, 140));
  return (
    <section>
      <h2>
        {store} stock for {sku}
      </h2>
      <p>{available} available</p>
      <Pickup store={store} />
      {children}
    </section>
  );
}
