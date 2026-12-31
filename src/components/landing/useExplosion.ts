import { useEffect, useRef, useState } from "react";

// Leave the final stretch pinned so the inspection markers are easy to tap.
const travel = 0.85;

export function useExplosion() {
  const track = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLElement>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const wrapper = track.current!;
    const scene = hero.current!;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let distance = 0;
    let frame = 0;
    function update() {
      frame = 0;
      if (!distance || reduced.matches) return;
      const position = -wrapper.getBoundingClientRect().top / distance;
      setProgress(Math.min(1, Math.max(0, position)));
    }
    function scroll() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    function measure() {
      distance = (wrapper.offsetHeight - scene.offsetHeight) * travel;
      scene.style.top = Math.min(0, window.innerHeight - scene.offsetHeight) + "px";
      scroll();
    }
    const observer = new ResizeObserver(measure);
    observer.observe(wrapper);
    observer.observe(scene);
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("resize", measure);
    };
  }, []);

  function seek(value: number, smooth = false) {
    const wrapper = track.current!;
    const distance = wrapper.offsetHeight - hero.current!.offsetHeight;
    if (!distance) {
      setProgress(value);
      return;
    }
    window.scrollTo({
      top:
        window.scrollY + wrapper.getBoundingClientRect().top + Math.ceil(distance * travel * value),
      behavior: smooth ? "smooth" : "instant",
    });
  }
  return { track, hero, progress, seek };
}
