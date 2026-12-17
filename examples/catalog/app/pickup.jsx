"use client";
import { useState } from "react";
export default function Pickup({ store }) {
  const [show, toggle] = useState(false);
  return (
    <div>
      <button onClick={() => toggle(!show)}>Pickup hours</button>
      {show && <p>{store} · 9 to 5</p>}
    </div>
  );
}
