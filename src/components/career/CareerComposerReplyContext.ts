import {
  createContext,
  useContext,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { CareerComposerReplyTarget } from "./types";

/**
 * What the next message is about (theme B): the message 답장하기 was chosen on, or the opportunity 질문하기 was chosen
 * on. The timeline and opportunity cards set it, the composer shows and sends it. One at a time: a new one replaces
 * it. CareerChatPanelProvider holds it and clears it when the conversation on screen changes.
 */
export type CareerComposerReplyContextValue = {
  replyTarget: CareerComposerReplyTarget | null;
  setReplyTarget: Dispatch<SetStateAction<CareerComposerReplyTarget | null>>;
};

export const CareerComposerReplyContext =
  createContext<CareerComposerReplyContextValue>({
    replyTarget: null,
    setReplyTarget: () => undefined,
  });

export const useCareerComposerReply = () =>
  useContext(CareerComposerReplyContext);
