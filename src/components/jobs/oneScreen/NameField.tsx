"use client";

import type { RefObject } from "react";
import { Input } from "@/components/ui/input";
import type { OneScreenCopy } from "@/lib/officialJobs/oneScreenCopy";
import {
  OneScreenFieldError,
  OneScreenFieldLabel,
} from "@/components/jobs/oneScreen/fields";
import { INPUT_CLASS } from "@/components/jobs/oneScreen/styles";

/** 이름: 이름 입력란 하나. Google로 로그인하면 Google 이름이 미리 들어간다. */
export default function OneScreenNameField({
  copy,
  id,
  value,
  fromGoogle,
  disabled,
  error,
  inputRef,
  onChange,
  onBlur,
}: {
  copy: OneScreenCopy;
  id: string;
  value: string;
  /** The value is the Google account's name, untouched. */
  fromGoogle: boolean;
  disabled?: boolean;
  error?: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onChange: (value: string) => void;
  onBlur: () => void;
}) {
  return (
    <div>
      <OneScreenFieldLabel htmlFor={id}>
        {fromGoogle ? copy.nameFromGoogle : copy.nameLabel}
      </OneScreenFieldLabel>
      <Input
        ref={inputRef}
        id={id}
        autoComplete="name"
        placeholder={copy.nameLabel}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-error`}
        className={INPUT_CLASS}
      />
      <OneScreenFieldError id={`${id}-error`} message={error} />
    </div>
  );
}
