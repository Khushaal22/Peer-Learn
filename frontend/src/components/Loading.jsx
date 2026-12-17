import { useRef } from "react";
import { gsap, reduced, useGSAP } from "../lib/gsap.js";

export default function Loading({ children }) {
  const flower = useRef(null);
  useGSAP(() => {
    if (!reduced(flower.current)) {
      gsap.to(flower.current, { rotation: 360, duration: 2, repeat: -1, ease: "none" });
    }
  }, []);
  return <p role="status"><span ref={flower} aria-hidden="true" className="loading-flower" />{children}</p>;
}
