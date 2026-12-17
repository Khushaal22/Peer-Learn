import { useEffect, useRef } from "react";
import { loadVanta } from "../lib/vanta.js";

const loadClouds = () => import("vanta/dist/vanta.clouds.min.js");
const cloudOptions = { scale: 3, scaleMobile: 6, speed: 0.8 };

const scenes = {
  globe: {
    load: () => import("vanta/dist/vanta.globe.min.js"),
    options: {
      backgroundColor: 0xf3edfc,
      color: 0x7041b8,
      color2: 0x9672dd,
      size: 1.08,
      scaleMobile: Math.max(1, window.devicePixelRatio / 1.5),
    },
  },
  clouds: { load: loadClouds, options: cloudOptions },
  soloClouds: {
    load: loadClouds,
    options: {
      ...cloudOptions,
      touchControls: true,
      minHeight: 200,
      minWidth: 200,
      skyColor: 0x03a9de,
      cloudColor: 0xe6f0f2,
      cloudShadowColor: 0x5d7990,
    },
  },
};

export default function VantaBackground({ scene, className }) {
  const container = useRef(null);

  useEffect(() => {
    const host = container.current;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const config = scenes[scene];
    let effect;
    let disposed = false;

    function onContextLost() {
      host.hidden = true;
    }

    function onContextRestored() {
      host.hidden = false;
    }

    function stop() {
      if (!effect) return;
      const renderer = effect.renderer;
      renderer?.domElement.removeEventListener("webglcontextlost", onContextLost);
      renderer?.domElement.removeEventListener("webglcontextrestored", onContextRestored);
      effect.destroy();
      renderer?.dispose();
      effect = null;
    }

    async function sync() {
      if (motion.matches) return stop();
      try {
        const mount = await loadVanta(config.load);
        if (disposed || motion.matches || effect) return;
        host.hidden = false;
        effect = mount(host, {
          mouseControls: true,
          touchControls: false,
          gyroControls: false,
          ...config.options,
        });
        const canvas = host.querySelector("canvas");
        if (!canvas) throw new Error("Vanta did not initialize its canvas.");
        canvas.addEventListener("webglcontextlost", onContextLost);
        canvas.addEventListener("webglcontextrestored", onContextRestored);
      } catch (error) {
        if (!disposed) {
          host.replaceChildren();
          host.hidden = true;
          console.warn("Vanta unavailable, using the fallback background.", error);
        }
      }
    }

    motion.addEventListener("change", sync);
    sync();
    return () => {
      disposed = true;
      motion.removeEventListener("change", sync);
      stop();
    };
  }, [scene]);

  return <div ref={container} className={className} aria-hidden="true" />;
}
