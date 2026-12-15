import { memo, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { History, Inbox, MessageSquare, Send, Settings, Users } from "lucide-react";

export const sections = [
  ["devices", "Devices", Users],
  ["send", "Send", Send],
  ["inbox", "Inbox", Inbox],
  ["history", "History", History],
  ["notes", "Notes", MessageSquare],
  ["settings", "Settings", Settings],
] as const;
export type Section = (typeof sections)[number][0];

type Position = { x: number; y: number; scaleX: number; scaleY: number };

export const SectionNavigation = memo(function SectionNavigation({
  current,
  navigate,
}: {
  current: Section;
  navigate: (section: Section) => void;
}) {
  const bar = useRef<HTMLElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const positions = useRef(new Map<Section, Position>());
  const active = useRef(current);

  function positionIndicator(section: Section) {
    const position = positions.current.get(section);
    if (!position || !indicator.current) return;
    const { x, y, scaleX, scaleY } = position;
    indicator.current.style.transform = `translate3d(${x}px,${y}px,0) scale(${scaleX},${scaleY})`;
  }

  useLayoutEffect(() => {
    const container = bar.current;
    const pill = indicator.current;
    if (!container || !pill) return;
    const links = [...container.querySelectorAll<HTMLAnchorElement>("a")];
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
      positionIndicator(active.current);
      container.dataset.pillReady = "true";
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    links.forEach((link) => observer.observe(link));
    void document.fonts.ready.then(measure);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    active.current = current;
    positionIndicator(current);
  }, [current]);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const directions = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
    if (!directions.includes(event.key) || !(event.target instanceof HTMLAnchorElement)) return;
    const links = Array.from(event.currentTarget.querySelectorAll("a"));
    const offset = event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1;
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
      <span className="ns-section-pill-wrap" aria-hidden>
        <span className="ns-section-pill" ref={indicator} />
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
