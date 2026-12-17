import { memo, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { History, Inbox, MessageSquare, Send, Users } from "lucide-react";

export const sections = [
  ["devices", "Devices", Users],
  ["send", "Send", Send],
  ["inbox", "Inbox", Inbox],
  ["history", "History", History],
  ["notes", "Notes", MessageSquare],
] as const;
export type Section = (typeof sections)[number][0] | "settings";

type Position = { x: number; y: number; scaleX: number; scaleY: number };
type ShapeFrame = Position & { offset: number };
const restingShape: Position = { x: 0, y: 0, scaleX: 1, scaleY: 1 };

function transform({ x, y, scaleX, scaleY }: Position, unit: "px" | "%" = "px") {
  return `translate3d(${x}${unit},${y}${unit},0) scale(${scaleX},${scaleY})`;
}

function currentShape(animation: Animation, frames: ShapeFrame[]): Position {
  const progress = animation.effect?.getComputedTiming().progress ?? 0;
  const index = frames.findIndex((frame) => frame.offset >= progress);
  const end = frames[index];
  const start = frames[index - 1];
  if (!start || !end) return end ?? restingShape;
  const fraction = (progress - start.offset) / (end.offset - start.offset);
  const interpolate = (from: number, to: number) => from + (to - from) * fraction;
  return {
    x: interpolate(start.x, end.x), y: interpolate(start.y, end.y),
    scaleX: interpolate(start.scaleX, end.scaleX), scaleY: interpolate(start.scaleY, end.scaleY),
  };
}

export const SectionNavigation = memo(function SectionNavigation({
  current,
  navigate,
}: {
  current: Section;
  navigate: (section: Section) => void;
}) {
  const bar = useRef<HTMLElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const lens = useRef<HTMLSpanElement>(null);
  const positions = useRef(new Map<Section, Position>());
  const active = useRef(current);
  const motion = useRef<MediaQueryList>(null);
  const deformation = useRef<{ animation: Animation; frames: ShapeFrame[] }>(null);

  useLayoutEffect(() => {
    const container = bar.current;
    const pill = indicator.current;
    if (!container || !pill) return;
    const links = [...container.querySelectorAll<HTMLAnchorElement>("a")];
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    motion.current = preference;
    let cancelled = false;
    function measure() {
      if (cancelled || !container || !pill) return;
      const first = links[0];
      if (!first?.offsetWidth || !first.offsetHeight) return;
      const width = first.offsetWidth;
      const height = first.offsetHeight;
      pill.style.width = width + "px";
      pill.style.height = height + "px";
      links.forEach((link, index) => {
        const section = sections[index]?.[0];
        if (section)
          positions.current.set(section, {
            x: link.offsetLeft,
            y: link.offsetTop,
            scaleX: link.offsetWidth / width,
            scaleY: link.offsetHeight / height,
          });
      });
      const position = positions.current.get(active.current);
      if (!position) return;
      const target = transform(position);
      if (pill.style.transform !== target) {
        // A resize can turn the bottom bar into a vertical rail.
        pill.getAnimations().forEach((animation) => animation.cancel());
        deformation.current?.animation.cancel();
        pill.style.transform = target;
        pill.getAnimations().forEach((animation) => animation.finish());
      }
      container.dataset.pillReady = "true";
    }
    const reduce = () => {
      if (preference.matches) deformation.current?.animation.cancel();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    links.forEach((link) => observer.observe(link));
    void document.fonts.ready.then(measure);
    preference.addEventListener("change", reduce);
    return () => {
      cancelled = true;
      observer.disconnect();
      preference.removeEventListener("change", reduce);
      deformation.current?.animation.cancel();
    };
  }, []);

  useLayoutEffect(() => {
    const previous = positions.current.get(active.current);
    const next = positions.current.get(current);
    active.current = current;
    if (!next || !indicator.current || !lens.current) {
      deformation.current?.animation.cancel();
      return;
    }
    indicator.current.style.transform = transform(next);
    if (!previous || previous === next || motion.current?.matches) return;
    const dx = next.x - previous.x;
    const dy = next.y - previous.y;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const stretch = document.documentElement.dataset.style === "glass" ? 0.13 : 0.055;
    const direction = Math.sign(horizontal ? dx : dy);
    const shape = (amount: number, shift: number): Position => ({
      x: horizontal ? shift * direction : 0,
      y: horizontal ? 0 : shift * direction,
      scaleX: horizontal ? 1 + amount : 1 - amount * 0.55,
      scaleY: horizontal ? 1 - amount * 0.55 : 1 + amount,
    });
    // Start from the current shape without reading tab geometry on selection.
    const moving = deformation.current;
    const start = moving?.animation.playState === "running"
      ? currentShape(moving.animation, moving.frames) : restingShape;
    moving?.animation.cancel();
    const frames = [
      { ...start, offset: 0 },
      { ...shape(stretch, 3), offset: 0.32 },
      { ...shape(-stretch * 0.23, 0), offset: 0.76 },
      { ...restingShape, offset: 1 },
    ];
    const animation = lens.current.animate(
      frames.map((frame) => ({ transform: transform(frame, "%"), offset: frame.offset })),
      { duration: 245, easing: "cubic-bezier(.2,.66,.26,1)" },
    );
    deformation.current = { animation, frames };
  }, [current]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const directions = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
    if (!directions.includes(event.key) || !(event.target instanceof HTMLAnchorElement)) return;
    const links = Array.from(event.currentTarget.querySelectorAll("a"));
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const offset = event.key === "ArrowUp" || event.key === (rtl ? "ArrowRight" : "ArrowLeft") ? -1 : 1;
    const next =
      event.key === "Home"
        ? links[0]
        : event.key === "End"
          ? links.at(-1)
          : links[(links.indexOf(event.target) + offset + links.length) % links.length];
    event.preventDefault();
    next?.focus({ preventScroll: true });
    next?.click();
  };

  return (
    <nav ref={bar} className="workspace-nav" aria-label="Sections" onKeyDown={onKeyDown}>
      <span className="ns-section-pill-wrap" data-visible={current !== "settings"} aria-hidden>
        <span className="ns-section-pill" ref={indicator}>
          <span className="ns-section-lens" ref={lens} />
        </span>
      </span>
      {sections.map(([key, label, Icon]) => (
        <a
          key={key}
          href={"#" + key}
          aria-current={current === key ? "page" : undefined}
          onClick={(event) => {
            event.preventDefault();
            navigate(key);
          }}
        >
          <Icon aria-hidden size={18} />
          <span>{label}</span>
        </a>
      ))}
    </nav>
  );
});
