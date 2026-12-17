'use client';

import * as React from 'react';
import { motion, type Variants } from 'motion/react';

import {
  getVariants,
  useAnimateIconContext,
  IconWrapper,
  type IconProps,
} from '@animate-ui/react/icons';

// Not in animate-ui: Hugeicons' PresentationBarChart01Icon (@hugeicons/core-free-icons) in animate-ui's form, so it sits in the
// same set. It has no motion of its own.
type PresentationBarChart01Props = IconProps<keyof typeof animations>;

const animations = {
  default: {
    shape: {},
  } satisfies Record<string, Variants>,
} as const;

function IconComponent({ size, ...props }: PresentationBarChart01Props) {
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
      <motion.path d="M12 18V22" strokeLinecap="round" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M10 18L5 22" strokeLinecap="round" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M14 18L19 22" strokeLinecap="round" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M2.5 12C2.5 14.8284 2.5 16.2426 3.37868 17.1213C4.25736 18 5.67157 18 8.5 18H15.5C18.3284 18 19.7426 18 20.6213 17.1213C21.5 16.2426 21.5 14.8284 21.5 12V8C21.5 5.17157 21.5 3.75736 20.6213 2.87868C19.7426 2 18.3284 2 15.5 2H8.5C5.67157 2 4.25736 2 3.37868 2.87868C2.5 3.75736 2.5 5.17157 2.5 8V12Z" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M8 13V10M12 13V7M16 13V11" strokeLinecap="round" variants={variants.shape} initial="initial" animate={controls} />
    </motion.svg>
  );
}

function PresentationBarChart01(props: PresentationBarChart01Props) {
  return <IconWrapper icon={IconComponent} {...props} />;
}

export {
  animations,
  PresentationBarChart01,
  PresentationBarChart01 as PresentationBarChart01Icon,
  type PresentationBarChart01Props,
  type PresentationBarChart01Props as PresentationBarChart01IconProps,
};
