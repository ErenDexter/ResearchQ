import { prefersReducedMotion } from 'svelte/motion';

/** A duration in ms, or 0 for people who ask for reduced motion. */
export const ms = (duration: number) => (prefersReducedMotion.current ? 0 : duration);
