'use client';

import * as React from 'react';
import { motion, type Variants } from 'motion/react';

import {
  getVariants,
  useAnimateIconContext,
  IconWrapper,
  type IconProps,
} from '@animate-ui/react/icons';

// Not in animate-ui: Hugeicons' Building06Icon (@hugeicons/core-free-icons) in animate-ui's form, so it sits in the
// same set. It has no motion of its own.
type Building06Props = IconProps<keyof typeof animations>;

const animations = {
  default: {
    shape: {},
  } satisfies Record<string, Variants>,
} as const;

function IconComponent({ size, ...props }: Building06Props) {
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
      <motion.path d="M12 2H6C3.518 2 3 2.518 3 5V22H15V5C15 2.518 14.482 2 12 2Z" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M18 8H15V22H21V11C21 8.518 20.482 8 18 8Z" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M8 6L10 6M8 9L10 9M8 12L10 12" strokeLinecap="round" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M11.5 22V18C11.5 17.0572 11.5 16.5858 11.2071 16.2929C10.9142 16 10.4428 16 9.5 16H8.5C7.55719 16 7.08579 16 6.79289 16.2929C6.5 16.5858 6.5 17.0572 6.5 18V22" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
    </motion.svg>
  );
}

function Building06(props: Building06Props) {
  return <IconWrapper icon={IconComponent} {...props} />;
}

export {
  animations,
  Building06,
  Building06 as Building06Icon,
  type Building06Props,
  type Building06Props as Building06IconProps,
};
