"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { createPortal } from "react-dom";
const Product = dynamic(
  async () => {
    const [product, pricing] = await Promise.all([
      import("catalog/Product"),
      import("catalog/pricing"),
    ]);
    if (product.stateHook !== useState || product.portal !== createPortal)
      throw Error("Duplicate React or React DOM");
    const Card = product.default;
    return function Order({ onTotal }) {
      return (
        <Card onChange={(quantity) => onTotal(pricing.formatPrice(quantity))} />
      );
    };
  },
  { ssr: false, loading: () => <p>Loading catalog…</p> },
);
export default function Shop() {
  const [total, setTotal] = useState("$0.00");
  return (
    <>
      <Product onTotal={setTotal} />
      <h2>
        Bag total <output>{total}</output>
      </h2>
    </>
  );
}
