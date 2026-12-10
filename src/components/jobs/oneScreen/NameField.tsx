"use client";

import type { RefObject } from "react";
import { Input } from "@/components/ui/input";
import type { OneScreenCopy } from "@/lib/officialJobs/oneScreenCopy";
import {
  OneScreenFieldError,
  OneScreenFieldLabel,
} from "@/components/jobs/oneScreen/fields";
import { INPUT_CLASS } from "@/components/jobs/oneScreen/styles";

/** 이름: 이름 입력란 하나. 이메일 코드로 가입할 때만 보인다(Google 계정은 그 이름을 쓴다, 12/8 시안). */
export default function OneScreenNameField({
  copy,
  id,
  value,
  disabled,
  error,
  inputRef,
  onChange,
  onBlur,
}: {
  copy: OneScreenCopy;
  id: string;
  value: string;
  disabled?: boolean;
  error?: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onChange: (value: string) => void;
  onBlur: () => void;
}) {
  return (
    <div>
      <OneScreenFieldLabel htmlFor={id}>{copy.nameLabel}</OneScreenFieldLabel>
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
