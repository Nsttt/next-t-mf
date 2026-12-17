"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import styles from "./product.module.css";
export { useState as stateHook, createPortal as portal };
export default function Product({ onChange }) {
  const [quantity, setQuantity] = useState(0);
  return (
    <section className={styles.card}>
      <p>CATALOG / 01</p>
      <h2>Trail mug</h2>
      <p>Enamel · 350 ml</p>
      <button
        onClick={() => {
          setQuantity(quantity + 1);
          onChange?.(quantity + 1);
        }}
      >
        Add to bag ({quantity})
      </button>
    </section>
  );
}
