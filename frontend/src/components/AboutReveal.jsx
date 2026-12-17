import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";
import { gsap, useGSAP } from "../lib/gsap.js";

gsap.registerPlugin(ScrollTrigger, SplitText);

export default function AboutReveal({ section }) {
  useGSAP(() => {
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      const heading = section.current.querySelector("h2");
      const title = SplitText.create(heading, { type: "words,chars", tag: "span" });
      const copy = SplitText.create(section.current.querySelector("p"), { type: "words", tag: "span" });

      gsap.timeline({
        defaults: { ease: "power3.out" },
        scrollTrigger: {
          trigger: heading,
          // About is the last section and can already fit entirely on tall screens.
          start: () => {
            const limit = ScrollTrigger.maxScroll(window);
            const top = heading.getBoundingClientRect().top + window.scrollY;
            return limit < 2 ? -1 : Math.min(limit / 2, Math.max(8, top - innerHeight * 0.84));
          },
          once: true,
        },
      })
        .from(title.chars, { yPercent: 42, opacity: 0.4, duration: 0.65, stagger: 0.032 })
        .from(copy.words, { y: 12, opacity: 0.45, duration: 0.55, stagger: 0.023 }, 0.24);
    });
    return () => media.revert();
  }, { scope: section });
  return null;
}
