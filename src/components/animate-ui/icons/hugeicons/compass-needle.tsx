'use client';

import * as React from 'react';
import { motion, type Variants } from 'motion/react';

import {
  getVariants,
  useAnimateIconContext,
  IconWrapper,
  type IconProps,
} from '@animate-ui/react/icons';

// Not in animate-ui: the circle and needle of Hugeicons' SafariIcon (@hugeicons/core-free-icons), without its four
// ticks or the line across the middle of the needle. On hover the needle swings and settles back, as a compass finds north.
type CompassNeedleProps = IconProps<keyof typeof animations>;

const animations = {
  default: {
    needle: {
      initial: { rotate: 0 },
      animate: {
        rotate: [0, 40, -20, 8, 0],
        transition: { duration: 0.8, ease: 'easeInOut' },
      },
    },
    circle: {},
  } satisfies Record<string, Variants>,
  'default-loop': {
    needle: {
      initial: { rotate: 0 },
      animate: {
        rotate: [0, 40, -20, 8, 0],
        transition: { duration: 0.8, ease: 'easeInOut', repeat: Infinity, repeatDelay: 0.4 },
      },
    },
    circle: {},
  } satisfies Record<string, Variants>,
} as const;

function IconComponent({ size, ...props }: CompassNeedleProps) {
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
      <motion.path
        d="M13.7214 13.7214C14.1043 13.3385 14.3231 12.828 14.7607 11.807L16.3172 8.17504C16.4736 7.81011 16.5518 7.62764 16.4621 7.53789C16.3724 7.44815 16.1899 7.52635 15.825 7.68275L12.193 9.23929C11.172 9.67688 10.6615 9.89567 10.2786 10.2786M13.7214 13.7214C13.3385 14.1043 12.828 14.3231 11.807 14.7607L8.17504 16.3172C7.81011 16.4736 7.62764 16.5518 7.53789 16.4621C7.44815 16.3724 7.52635 16.1899 7.68275 15.825L9.23929 12.193C9.67688 11.172 9.89567 10.6615 10.2786 10.2786"
        strokeLinecap="round"
        strokeLinejoin="round"
        variants={variants.needle}
        style={{ transformBox: 'view-box', transformOrigin: '12px 12px' }}
        initial="initial"
        animate={controls}
      />
      <motion.path
        d="M22 12C22 17.5228 17.5228 22 12 22C6.47715 22 2 17.5228 2 12C2 6.47715 6.47715 2 12 2C17.5228 2 22 6.47715 22 12Z"
        strokeLinecap="round"
        strokeLinejoin="round"
        variants={variants.circle}
        initial="initial"
        animate={controls}
      />
    </motion.svg>
  );
}

function CompassNeedle(props: CompassNeedleProps) {
  return <IconWrapper icon={IconComponent} {...props} />;
}

export {
  animations,
  CompassNeedle,
  CompassNeedle as CompassNeedleIcon,
  type CompassNeedleProps,
  type CompassNeedleProps as CompassNeedleIconProps,
};
