"use client";
import { useState } from "react";
import Product from "catalog/Product/ssr";
export default function Order() {
  const [count, setCount] = useState(0);
  return (
    <>
      <Product onChange={setCount} />
      <output>In bag: {count}</output>
    </>
  );
}
