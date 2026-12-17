'use client';

import * as React from 'react';
import { motion, type Variants } from 'motion/react';

import {
  getVariants,
  useAnimateIconContext,
  IconWrapper,
  type IconProps,
} from '@animate-ui/react/icons';

// Not in animate-ui: Hugeicons' SmilePlusIcon (@hugeicons/core-free-icons) in animate-ui's form, so it sits in the
// same set. It has no motion of its own.
type SmilePlusProps = IconProps<keyof typeof animations>;

const animations = {
  default: {
    shape: {},
  } satisfies Record<string, Variants>,
} as const;

function IconComponent({ size, ...props }: SmilePlusProps) {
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
      <motion.path d="M21.3 10.5C21.4311 11.1462 21.5 11.8151 21.5 12.5C21.5 18.0228 17.0228 22.5 11.5 22.5C5.97715 22.5 1.5 18.0228 1.5 12.5C1.5 6.97715 5.97715 2.5 11.5 2.5C12.1849 2.5 12.8538 2.56886 13.5 2.70004" strokeLinecap="round" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M19.494 1.5V7.5M22.5 4.494L16.5 4.494" strokeLinecap="round" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M7.5 15.5C8.41212 16.7144 9.86433 17.5 11.5 17.5C13.1357 17.5 14.5879 16.7144 15.5 15.5" strokeLinecap="round" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M15.125 8.887V9.41649M7.875 8.887V9.41649M8.25 9.25C8.25 8.83579 8.08211 8.5 7.875 8.5C7.66789 8.5 7.5 8.83579 7.5 9.25C7.5 9.66421 7.66789 10 7.875 10C8.08211 10 8.25 9.66421 8.25 9.25ZM15.5 9.25C15.5 8.83579 15.3321 8.5 15.125 8.5C14.9179 8.5 14.75 8.83579 14.75 9.25C14.75 9.66421 14.9179 10 15.125 10C15.3321 10 15.5 9.66421 15.5 9.25Z" strokeLinecap="round" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
    </motion.svg>
  );
}

function SmilePlus(props: SmilePlusProps) {
  return <IconWrapper icon={IconComponent} {...props} />;
}

export {
  animations,
  SmilePlus,
  SmilePlus as SmilePlusIcon,
  type SmilePlusProps,
  type SmilePlusProps as SmilePlusIconProps,
};
