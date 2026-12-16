/**
 * 地图与时间轴共用的缩放、平移手势：
 * - 触控板捏合：Chromium 发 ctrlKey 的 wheel，WebKit（桌面 app 的 WKWebView、Safari）发 gesturestart / gesturechange（scale）；⌃+滚轮同捏合。
 * - 鼠标滚轮（按行滚动，或整数大步长、没有横向分量）：缩放。
 * - 触控板双指滑动：平移；只认横向的（时间轴）遇到竖向滑动不拦，交给外面的面板滚动。
 * - 触屏双指：按两指距离缩放、按中点平移；第二指按下时调用 onPinchStart，让单指拖动停下。
 */
type Pt = { x: number; y: number };

export interface GestureHandlers {
  zoom(factor: number, at: Pt): void;
  pan(dx: number, dy: number): void;
  /** 只接横向平移（竖向滚动留给外面） */
  horizontalOnly?: boolean;
  onPinchStart?(): void;
}

const isMouseWheel = (event: WheelEvent) =>
  event.deltaMode !== 0 || (event.deltaX === 0 && Number.isInteger(event.deltaY) && Math.abs(event.deltaY) >= 50);

interface GestureEvent extends UIEvent { scale: number; clientX: number; clientY: number }

export function bindGestures(el: Element, handlers: GestureHandlers): void {
  const local = (clientX: number, clientY: number): Pt => {
    const rect = el.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  };
  let gesturing = false;

  el.addEventListener('wheel', (e) => {
    const event = e as WheelEvent;
    if (event.ctrlKey) {
      // 捏合：WebKit 已由 gesture 事件处理
      event.preventDefault();
      if (!gesturing) handlers.zoom(Math.exp(-event.deltaY * 0.01), local(event.clientX, event.clientY));
      return;
    }
    if (isMouseWheel(event)) {
      event.preventDefault();
      handlers.zoom(Math.exp(-event.deltaY * 0.002), local(event.clientX, event.clientY));
      return;
    }
    if (handlers.horizontalOnly) {
      if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
      event.preventDefault();
      handlers.pan(-event.deltaX, 0);
      return;
    }
    event.preventDefault();
    handlers.pan(-event.deltaX, -event.deltaY);
  }, { passive: false });

  let lastScale = 1;
  el.addEventListener('gesturestart', (e) => {
    e.preventDefault();
    gesturing = true;
    lastScale = 1;
  });
  el.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    const event = e as GestureEvent;
    if (!event.scale) return;
    handlers.zoom(event.scale / lastScale, local(event.clientX, event.clientY));
    lastScale = event.scale;
  });
  el.addEventListener('gestureend', (e) => {
    e.preventDefault();
    gesturing = false;
  });

  // 触屏双指
  const touches = new Map<number, Pt>();
  let pinch: { dist: number; mid: Pt } | null = null;
  const measure = () => {
    const [a, b] = [...touches.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  };
  el.addEventListener('pointerdown', (e) => {
    const event = e as PointerEvent;
    if (event.pointerType !== 'touch') return;
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touches.size === 2) {
      handlers.onPinchStart?.();
      pinch = measure();
    }
  });
  el.addEventListener('pointermove', (e) => {
    const event = e as PointerEvent;
    if (!touches.has(event.pointerId)) return;
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!pinch || touches.size !== 2) return;
    const now = measure();
    handlers.pan(now.mid.x - pinch.mid.x, handlers.horizontalOnly ? 0 : now.mid.y - pinch.mid.y);
    handlers.zoom(now.dist / pinch.dist, local(now.mid.x, now.mid.y));
    pinch = now;
  });
  const lift = (e: Event) => {
    touches.delete((e as PointerEvent).pointerId);
    if (touches.size < 2) pinch = null;
  };
  el.addEventListener('pointerup', lift);
  el.addEventListener('pointercancel', lift);
}

