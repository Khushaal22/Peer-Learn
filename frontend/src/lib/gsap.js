import gsap from "gsap";
import { useGSAP } from "@gsap/react";

gsap.registerPlugin(useGSAP);

export { gsap, useGSAP };

export function reduced(node) {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    !!node.closest('[data-motion="reduced"]');
}

export function animate(node, from, to) {
  if (!reduced(node)) gsap.fromTo(node, from, { ease: "power3.out", overwrite: true, ...to });
}
