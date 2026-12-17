import { animate, gsap, reduced, useGSAP } from "../lib/gsap.js";

const haloTargets = ".sr-button, button.primary, .ws-toolbar button, .timer-actions button";
const shineTargets = 'button, [role="button"], .sr-button, .ws-sidebar a, summary';

export default function Interactions() {
  useGSAP(() => {
    const events = new AbortController();
    const options = { signal: events.signal, capture: true };
    const burst = document.createElement("span");
    burst.className = "click-orb";
    burst.setAttribute("aria-hidden", "true");
    const halo = document.createElement("span");
    halo.className = "cursor-halo";
    halo.setAttribute("aria-hidden", "true");
    const moveX = gsap.quickTo(halo, "x", { duration: 0.18, ease: "power3.out" });
    const moveY = gsap.quickTo(halo, "y", { duration: 0.18, ease: "power3.out" });

    function follow(event) {
      if (event.pointerType !== "mouse" || event.buttons) return;
      const button = event.target.closest(haloTargets);
      if (!button || button.matches(':disabled, [aria-disabled="true"]') || reduced(button)) {
        halo.remove();
        return;
      }
      if (!halo.isConnected) {
        (button.closest("dialog") || document.fullscreenElement || document.body).append(halo);
        moveX(event.clientX, event.clientX);
        moveY(event.clientY, event.clientY);
        animate(halo, { scale: 0.5, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.2, overwrite: "auto" });
      } else {
        moveX(event.clientX);
        moveY(event.clientY);
      }
    }

    const hide = () => halo.remove();

    function shine(event) {
      const button = event.target.closest(shineTargets);
      if (!button || button.matches(':disabled, [aria-disabled="true"]')) return;
      if (event.relatedTarget instanceof Node && button.contains(event.relatedTarget)) return;
      if (event.type === "focusin" && !button.matches(":focus-visible")) return;

      const still = reduced(button);
      const duration = 0.5;
      button.dataset.shining = "";
      gsap.fromTo(button, { "--glint": still ? "50%" : "0%" }, {
        "--glint": still ? "50%" : "105%", duration, ease: "none", overwrite: "auto",
      });
      gsap.fromTo(button, { "--shine-opacity": 1 }, {
        "--shine-opacity": 0,
        duration,
        ease: "power3.in",
        overwrite: "auto",
        onComplete: () => {
          delete button.dataset.shining;
          button.style.removeProperty("--glint");
          button.style.removeProperty("--shine-opacity");
        },
      });
    }

    function press(event) {
      if (!event.isPrimary || event.button !== 0 || reduced(event.target)) return;
      const button = event.target.closest("button, a, summary");
      if (!button || button.matches(':disabled, [aria-disabled="true"], .ws-drag')) return;
      const host = button.closest("dialog") || document.fullscreenElement || document.body;
      host.append(burst);
      gsap.fromTo(burst, { x: event.clientX, y: event.clientY, scale: 0.25, opacity: 1 },
        { scale: 1.35, opacity: 0, duration: 0.48, ease: "power2.out", overwrite: true,
          onComplete: () => burst.remove() });
    }

    document.addEventListener("pointerover", shine, options);
    document.addEventListener("pointermove", follow, options);
    document.addEventListener("pointerdown", hide, options);
    document.addEventListener("pointerout", event => {
      if (!event.relatedTarget?.closest?.(haloTargets)) hide();
    }, options);
    document.addEventListener("scroll", hide, options);
    window.addEventListener("blur", hide, options);
    document.addEventListener("focusin", shine, options);
    document.addEventListener("pointerdown", press, options);
    return () => {
      events.abort();
      hide();
      gsap.killTweensOf(burst);
      burst.remove();
    };
  }, []);
  return null;
}
