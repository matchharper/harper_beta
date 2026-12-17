'use client';

import * as React from 'react';
import { motion, type Variants } from 'motion/react';

import {
  getVariants,
  useAnimateIconContext,
  IconWrapper,
  type IconProps,
} from '@animate-ui/react/icons';

// Not in animate-ui: Hugeicons' Image01Icon (@hugeicons/core-free-icons) in animate-ui's form, so it sits in the
// same set. It has no motion of its own.
type Image01Props = IconProps<keyof typeof animations>;

const animations = {
  default: {
    shape: {},
  } satisfies Record<string, Variants>,
} as const;

function IconComponent({ size, ...props }: Image01Props) {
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
      <motion.circle cx="7.5" cy="7.5" r="1.5" strokeLinecap="round" strokeLinejoin="round" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M2.5 12C2.5 7.52166 2.5 5.28249 3.89124 3.89124C5.28249 2.5 7.52166 2.5 12 2.5C16.4783 2.5 18.7175 2.5 20.1088 3.89124C21.5 5.28249 21.5 7.52166 21.5 12C21.5 16.4783 21.5 18.7175 20.1088 20.1088C18.7175 21.5 16.4783 21.5 12 21.5C7.52166 21.5 5.28249 21.5 3.89124 20.1088C2.5 18.7175 2.5 16.4783 2.5 12Z" variants={variants.shape} initial="initial" animate={controls} />
      <motion.path d="M5 21C9.37246 15.775 14.2741 8.88406 21.4975 13.5424" variants={variants.shape} initial="initial" animate={controls} />
    </motion.svg>
  );
}

function Image01(props: Image01Props) {
  return <IconWrapper icon={IconComponent} {...props} />;
}

export {
  animations,
  Image01,
  Image01 as Image01Icon,
  type Image01Props,
  type Image01Props as Image01IconProps,
};
