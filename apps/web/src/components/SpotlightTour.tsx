import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  computeTooltipPlacement,
  findVisibleTourElement,
  type RectLike,
  type SizeLike,
  type TourStep,
} from '../lib/onboardingTour';

const HIGHLIGHT_PADDING = 6;
const HIGHLIGHT_RADIUS = 12;

type TourCopyKey =
  | 'tour.steps.tripSelector.title'
  | 'tour.steps.tripSelector.description'
  | 'tour.steps.startingPoint.title'
  | 'tour.steps.startingPoint.description'
  | 'tour.steps.omnibox.title'
  | 'tour.steps.omnibox.description'
  | 'tour.steps.dayItinerary.title'
  | 'tour.steps.dayItinerary.description'
  | 'tour.steps.explore.title'
  | 'tour.steps.explore.description'
  | 'tour.steps.mapControls.title'
  | 'tour.steps.mapControls.description'
  | 'tour.steps.shareTrip.title'
  | 'tour.steps.shareTrip.description';

export interface SpotlightTourProps {
  open: boolean;
  steps: readonly TourStep[];
  onPrepareStep: (step: TourStep) => void;
  onComplete: () => void;
  onSkip: () => void;
}

function measureElement(element: HTMLElement): RectLike {
  const rect = element.getBoundingClientRect();
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
}

function computeHighlightRect(target: RectLike, viewport: SizeLike): RectLike {
  const left = Math.max(0, target.left - HIGHLIGHT_PADDING);
  const top = Math.max(0, target.top - HIGHLIGHT_PADDING);
  const right = Math.min(viewport.width, target.left + target.width + HIGHLIGHT_PADDING);
  const bottom = Math.min(viewport.height, target.top + target.height + HIGHLIGHT_PADDING);
  return {
    left,
    top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

function buildBackdropPath(target: RectLike, viewport: SizeLike): string {
  const outer = `M 0 0 H ${viewport.width} V ${viewport.height} H 0 Z`;
  const rect = computeHighlightRect(target, viewport);
  if (rect.width <= 0 || rect.height <= 0) {
    return outer;
  }
  const radius = Math.min(HIGHLIGHT_RADIUS, rect.width / 2, rect.height / 2);
  const x = rect.left;
  const y = rect.top;
  const right = x + rect.width;
  const bottom = y + rect.height;
  const hole = [
    `M ${x + radius} ${y}`,
    `H ${right - radius}`,
    `Q ${right} ${y} ${right} ${y + radius}`,
    `V ${bottom - radius}`,
    `Q ${right} ${bottom} ${right - radius} ${bottom}`,
    `H ${x + radius}`,
    `Q ${x} ${bottom} ${x} ${bottom - radius}`,
    `V ${y + radius}`,
    `Q ${x} ${y} ${x + radius} ${y}`,
    'Z',
  ].join(' ');
  return `${outer} ${hole}`;
}

/**
 * Interactive spotlight onboarding tour rendered through a portal above every
 * modal/map layer. Mounting a fresh session whenever `open` flips to `true`
 * guarantees `stepIndex` always starts at 0.
 */
export function SpotlightTour(props: SpotlightTourProps): React.JSX.Element | null {
  if (!props.open) {
    return null;
  }
  return <SpotlightTourSession {...props} />;
}

function SpotlightTourSession({
  open,
  steps,
  onPrepareStep,
  onComplete,
  onSkip,
}: SpotlightTourProps): React.JSX.Element | null {
  const { t, i18n } = useTranslation();
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<RectLike | null>(null);
  const [tooltipSize, setTooltipSize] = useState<SizeLike>({ width: 0, height: 0 });
  const [viewport, setViewport] = useState<SizeLike>(() => ({
    width: typeof window === 'undefined' ? 1024 : window.innerWidth,
    height: typeof window === 'undefined' ? 768 : window.innerHeight,
  }));
  const tooltipRef = useRef<HTMLDivElement>(null);

  const activeStep = steps[stepIndex] ?? null;

  useEffect(() => {
    if (!open) {
      return;
    }
    const updateViewport = (): void => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    return () => window.removeEventListener('resize', updateViewport);
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    if (steps.length === 0) {
      onSkip();
      return;
    }
    const step = steps[stepIndex];
    if (!step) {
      onSkip();
      return;
    }

    setTargetRect(null);
    onPrepareStep(step);

    let cancelled = false;
    let resolved = false;
    let rafOne = 0;
    let rafTwo = 0;
    let timeoutId = 0;
    let observer: ResizeObserver | null = null;
    let targetElement: HTMLElement | null = null;

    const measureTarget = (element: HTMLElement): void => {
      if (cancelled) {
        return;
      }
      setTargetRect(measureElement(element));
    };

    const handleViewportChange = (): void => {
      if (targetElement) {
        measureTarget(targetElement);
      }
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };

    const handleScroll = (): void => {
      if (targetElement) {
        measureTarget(targetElement);
      }
    };

    const detachTarget = (): void => {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (targetElement) {
        targetElement = null;
        window.removeEventListener('resize', handleViewportChange);
        window.removeEventListener('scroll', handleScroll, true);
      }
    };

    const resolve = (): void => {
      if (cancelled || resolved) {
        return;
      }
      resolved = true;
      window.clearTimeout(timeoutId);
      window.cancelAnimationFrame(rafOne);
      window.cancelAnimationFrame(rafTwo);

      const element = findVisibleTourElement(step.selectors);
      if (!element) {
        let nextVisibleIndex = -1;
        for (let offset = 1; offset < steps.length; offset += 1) {
          const candidateIndex = stepIndex + offset;
          if (candidateIndex >= steps.length) {
            break;
          }
          const candidate = steps[candidateIndex];
          if (candidate && findVisibleTourElement(candidate.selectors)) {
            nextVisibleIndex = candidateIndex;
            break;
          }
        }
        if (nextVisibleIndex === -1) {
          for (let index = 0; index < stepIndex; index += 1) {
            const candidate = steps[index];
            if (candidate && findVisibleTourElement(candidate.selectors)) {
              nextVisibleIndex = index;
              break;
            }
          }
        }
        if (nextVisibleIndex === -1) {
          onSkip();
        } else {
          setStepIndex(nextVisibleIndex);
        }
        return;
      }

      const initialRect = element.getBoundingClientRect();
      const isOutOfView =
        initialRect.top < 0 ||
        initialRect.left < 0 ||
        initialRect.bottom > window.innerHeight ||
        initialRect.right > window.innerWidth;
      if (isOutOfView) {
        element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }

      targetElement = element;
      measureTarget(element);
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => measureTarget(element));
        observer.observe(element);
      }
      window.addEventListener('resize', handleViewportChange);
      window.addEventListener('scroll', handleScroll, true);
    };

    rafOne = window.requestAnimationFrame(() => {
      rafTwo = window.requestAnimationFrame(resolve);
    });
    timeoutId = window.setTimeout(resolve, 80);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafOne);
      window.cancelAnimationFrame(rafTwo);
      window.clearTimeout(timeoutId);
      detachTarget();
    };
  }, [open, stepIndex, steps, onPrepareStep, onSkip]);

  useLayoutEffect(() => {
    const element = tooltipRef.current;
    if (!element) {
      return undefined;
    }
    const updateSize = (): void => {
      const rect = element.getBoundingClientRect();
      setTooltipSize((current) => {
        if (
          Math.abs(current.width - rect.width) < 0.5 &&
          Math.abs(current.height - rect.height) < 0.5
        ) {
          return current;
        }
        return { width: rect.width, height: rect.height };
      });
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, [activeStep?.id, stepIndex, targetRect !== null, i18n.language]);

  const isFirstStep = stepIndex === 0;
  const isLastStep = stepIndex >= steps.length - 1;

  const goNext = (): void => {
    if (isLastStep) {
      onComplete();
      return;
    }
    setStepIndex((current) => Math.min(current + 1, steps.length - 1));
  };

  const goBack = (): void => {
    if (isFirstStep) {
      return;
    }
    setStepIndex((current) => Math.max(current - 1, 0));
  };

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        onSkip();
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (stepIndex >= steps.length - 1) {
          onComplete();
        } else {
          setStepIndex((current) => Math.min(current + 1, steps.length - 1));
        }
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setStepIndex((current) => Math.max(current - 1, 0));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, stepIndex, steps.length, onComplete, onSkip]);

  if (!activeStep || !targetRect || typeof document === 'undefined') {
    return null;
  }

  const highlightRect = computeHighlightRect(targetRect, viewport);
  const backdropPath = buildBackdropPath(targetRect, viewport);
  const tooltipPosition = computeTooltipPlacement(
    targetRect,
    tooltipSize,
    viewport,
    activeStep.preferredPlacement,
  );
  const currentStepNumber = stepIndex + 1;
  const totalSteps = steps.length;

  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[2000]">
      <svg
        className="pointer-events-auto fixed inset-0 h-full w-full"
        viewBox={`0 0 ${viewport.width} ${viewport.height}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path fill="rgba(15, 23, 42, 0.55)" fillRule="evenodd" d={backdropPath} />
      </svg>

      <div
        className="pointer-events-none fixed rounded-[12px] border-2 border-brand-500 shadow-[0_0_0_4px_rgba(20,184,166,0.28)]"
        style={{
          top: highlightRect.top,
          left: highlightRect.left,
          width: highlightRect.width,
          height: highlightRect.height,
        }}
        aria-hidden="true"
      />

      <div
        ref={tooltipRef}
        role="dialog"
        aria-modal="true"
        aria-label={t('tour.dialogAria')}
        className="pointer-events-auto fixed w-[min(320px,calc(100vw-24px))] rounded-2xl border border-slate-100 bg-white p-4 shadow-2xl"
        style={{ top: tooltipPosition.top, left: tooltipPosition.left }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="rounded-full bg-brand-50 px-2 py-0.5 text-[10.5px] font-semibold text-brand-700">
            {t('tour.stepBadge', { current: currentStepNumber, total: totalSteps })}
          </span>
          <div className="flex items-center gap-1" aria-hidden="true">
            {steps.map((step, index) => (
              <span
                key={step.id}
                className={`h-1.5 rounded-full transition-all ${
                  index === stepIndex ? 'w-4 bg-brand-600' : 'w-1.5 bg-slate-200'
                }`}
              />
            ))}
          </div>
        </div>

        <h3 className="mt-2.5 text-[15px] font-bold text-slate-900">
          {t(activeStep.titleKey as TourCopyKey)}
        </h3>
        <p className="mt-1 text-[13px] leading-relaxed text-slate-600">
          {t(activeStep.descriptionKey as TourCopyKey)}
        </p>

        <div className="mt-3.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onSkip}
            className="rounded-lg px-1.5 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-50 hover:text-slate-700"
          >
            {t('tour.skip')}
          </button>
          <div className="flex items-center gap-1.5">
            {!isFirstStep ? (
              <button
                type="button"
                onClick={goBack}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                {t('tour.back')}
              </button>
            ) : null}
            <button
              type="button"
              onClick={goNext}
              className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700"
            >
              {isLastStep ? t('tour.done') : t('tour.next')}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
