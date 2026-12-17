'use client';

import * as React from 'react';
import { motion, type Variants } from 'motion/react';

import {
  getVariants,
  useAnimateIconContext,
  IconWrapper,
  type IconProps,
} from '@animate-ui/react/icons';

/**
 * Hugeicons' message-01 bubble, empty at rest. On hover three dots fade in one after another, stretch as
 * animate-ui's lucide message-circle-more does while the bubble tips about its tail, and fade out again.
 * https://animate-ui.com/docs/icons/lucide-icons (message-circle-more)
 */
type Message01MoreProps = IconProps<keyof typeof animations>;

// The bubble's middle, where the dots sit.
const CY = 11.73;
// Fade in, stretch, settle, fade out.
const TIMES = [0, 0.22, 0.45, 0.68, 1];
const dot = (delay: number): Variants => ({
  initial: {
    opacity: 0,
    y1: CY,
    y2: CY,
    transition: { duration: 0.15, ease: 'easeOut' },
  },
  animate: {
    opacity: [0, 1, 1, 1, 0],
    y1: [CY, CY, CY - 1.5, CY, CY],
    y2: [CY, CY, CY + 1.5, CY, CY],
    transition: { ease: 'easeInOut', duration: 1.2, times: TIMES, delay },
  },
});

const animations = {
  default: {
    group: {
      initial: { rotate: 0 },
      animate: {
        transformOrigin: 'bottom left',
        rotate: [0, 8, -8, 2, 0],
        transition: { ease: 'easeInOut', duration: 0.8, times: [0, 0.4, 0.6, 0.8, 1] },
      },
    },
    path: {},
    dot1: dot(0.16),
    dot2: dot(0.08),
    dot3: dot(0),
  } satisfies Record<string, Variants>,
} as const;

// Round caps on a zero-length line draw the dots; a little heavier than the bubble's line so they read as dots.
const DOT_STROKE = 2.25;

function IconComponent({ size, ...props }: Message01MoreProps) {
  const { controls } = useAnimateIconContext();
  const variants = getVariants(animations);

  return (
    <motion.svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      {...props}
    >
      <motion.g variants={variants.group} initial="initial" animate={controls}>
        <motion.path
          d="M14.1706 20.8905C18.3536 20.6125 21.6856 17.2332 21.9598 12.9909C22.0134 12.1607 22.0134 11.3009 21.9598 10.4707C21.6856 6.22838 18.3536 2.84913 14.1706 2.57107C12.7435 2.47621 11.2536 2.47641 9.8294 2.57107C5.64639 2.84913 2.31441 6.22838 2.04024 10.4707C1.98659 11.3009 1.98659 12.1607 2.04024 12.9909C2.1401 14.536 2.82343 15.9666 3.62791 17.1746C4.09501 18.0203 3.78674 19.0758 3.30021 19.9978C2.94941 20.6626 2.77401 20.995 2.91484 21.2351C3.05568 21.4752 3.37026 21.4829 3.99943 21.4982C5.24367 21.5285 6.08268 21.1757 6.74868 20.6846C7.1264 20.4061 7.31527 20.2668 7.44544 20.2508C7.5756 20.2348 7.83177 20.3403 8.34401 20.5513C8.8044 20.7409 9.33896 20.8579 9.8294 20.8905C11.2536 20.9852 12.7435 20.9854 14.1706 20.8905Z"
          strokeLinejoin="round"
          variants={variants.path}
          initial="initial"
          animate={controls}
        />
        {([16, 12, 8] as const).map((x, index) => (
          <motion.line
            key={x}
            x1={x}
            y1={CY}
            x2={x}
            y2={CY}
            strokeWidth={DOT_STROKE}
            strokeLinecap="round"
            variants={variants[`dot${index + 1}` as 'dot1' | 'dot2' | 'dot3']}
            initial="initial"
            animate={controls}
          />
        ))}
      </motion.g>
    </motion.svg>
  );
}

function Message01More(props: Message01MoreProps) {
  return <IconWrapper icon={IconComponent} {...props} />;
}

export {
  animations,
  Message01More,
  Message01More as Message01MoreIcon,
  type Message01MoreProps,
  type Message01MoreProps as Message01MoreIconProps,
};
