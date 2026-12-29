import { useEffect, useRef, useState } from "react";

export function useDraggablePanel() {
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef(null);

  useEffect(() => {
    const resetPosition = () => {
      dragRef.current = null;
      setIsDragging(false);
      setPosition({ x: 0, y: 0 });
    };
    window.addEventListener("resize", resetPosition);
    return () => window.removeEventListener("resize", resetPosition);
  }, []);

  const handleDragStart = (event) => {
    if (event.button !== 0 || !event.isPrimary || dragRef.current) return;
    if (event.target.closest("input, button, a, label, [data-no-drag]")) return;

    const bounds = event.currentTarget.getBoundingClientRect();
    const topBoundary =
      document.getElementById("MainNavigation")?.getBoundingClientRect().bottom ?? 0;
    const minX = position.x - bounds.left;
    const minY = position.y - bounds.top + topBoundary;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX - position.x,
      startY: event.clientY - position.y,
      minX,
      minY,
      maxX: minX + Math.max(0, document.documentElement.clientWidth - bounds.width),
      maxY: minY + Math.max(0, window.innerHeight - topBoundary - bounds.height),
    };
    setIsDragging(true);
    event.preventDefault();
  };

  const handleDragMove = (event) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) {
      handleDragEnd(event);
      return;
    }

    setPosition({
      x: Math.max(drag.minX, Math.min(drag.maxX, event.clientX - drag.startX)),
      y: Math.max(drag.minY, Math.min(drag.maxY, event.clientY - drag.startY)),
    });
  };

  const handleDragEnd = (event) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
      setIsDragging(false);
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return {
    isDragging,
    dragProps: {
      style: { transform: `translate(${position.x}px, ${position.y}px)` },
      onPointerDown: handleDragStart,
      onPointerMove: handleDragMove,
      onPointerUp: handleDragEnd,
      onPointerCancel: handleDragEnd,
      onLostPointerCapture: handleDragEnd,
    },
  };
}
