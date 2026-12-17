'use client';

import * as React from 'react';
import { motion, type Variants } from 'motion/react';

import {
  getVariants,
  useAnimateIconContext,
  IconWrapper,
  type IconProps,
} from '@animate-ui/react/icons';

// Not in animate-ui: Hugeicons' NotebookIcon (@hugeicons/core-free-icons) in animate-ui's form, so it sits in the
// same set. It has no motion of its own.
type NotebookProps = IconProps<keyof typeof animations>;

const animations = {
  default: {
    shape: {},
  } satisfies Record<string, Variants>,
} as const;

function IconComponent({ size, ...props }: NotebookProps) {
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
      <motion.path d="M10 11H13.5M10 7H17" strokeLinecap="round" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M13 2H12.5C8.72877 2 6.84314 2 5.67157 3.17158C4.5 4.34315 4.5 6.22877 4.5 10V14C4.5 17.7712 4.5 19.6569 5.67157 20.8284C6.84315 22 8.72876 22 12.5 22H13C16.7712 22 18.6569 22 19.8284 20.8284C21 19.6569 21 17.7712 21 14V10C21 6.22877 21 4.34315 19.8284 3.17157C18.6569 2 16.7712 2 13 2Z" strokeLinecap="round" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M6 6H3M6 12H3M6 18H3" strokeLinecap="round" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
    </motion.svg>
  );
}

function Notebook(props: NotebookProps) {
  return <IconWrapper icon={IconComponent} {...props} />;
}

export {
  animations,
  Notebook,
  Notebook as NotebookIcon,
  type NotebookProps,
  type NotebookProps as NotebookIconProps,
};
