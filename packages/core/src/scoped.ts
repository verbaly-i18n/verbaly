import type { DictionaryInput, FromData, KeysOf, MessageAt, OneKey } from './types';
import type { Params, Register, TArgs, TFunction } from './types';

// the project's messages once its types are generated, each with the params it takes
type Registered = Register extends { messages: infer M } ? { registered: M } : DictionaryInput;

// the dictionary t was typed by, or the project's own: the rule TOf follows
type SourceOf<T> =
  T extends TFunction<infer D> ? (DictionaryInput extends D ? Registered : D) : Registered;

type Keys<S> = S extends { registered: infer M }
  ? keyof M & string
  : S extends DictionaryInput
    ? KeysOf<S>
    : string;

type ArgsAt<S, K extends string> = S extends { registered: infer M }
  ? K extends keyof M
    ? [M[K]] extends [never]
      ? []
      : [M[K]]
    : [params?: Params]
  : S extends DictionaryInput
    ? TArgs<MessageAt<S, K>>
    : [params?: Params];

// every group a key sits in: a.b.c is in a and in a.b
type GroupOf<K extends string> = string extends K
  ? string
  : K extends `${infer Head}.${infer Rest}`
    ? Head | `${Head}.${GroupOf<Rest>}`
    : never;

// what is left of the keys of a group; a group that comes from data leaves any key
type Under<K extends string, P extends string> = string extends K
  ? string
  : FromData<P> extends true
    ? string
    : K extends `${P}.${infer Rest}`
      ? Rest
      : never;

type Known<A, Allowed> = FromData<A> extends true ? A : A extends Allowed ? A : Allowed;

// t for the keys of one group, with the rules t has: a literal must exist, data passes
export interface ScopedT<S, P extends string> {
  <K extends Under<Keys<S>, P> | (string & {})>(
    key: Known<K, Under<Keys<S>, P>>,
    ...args: [K] extends [never]
      ? [params?: Params]
      : OneKey<K> extends false
        ? [params?: Params]
        : FromData<K> extends true
          ? [params?: Params]
          : K extends Under<Keys<S>, P>
            ? ArgsAt<S, `${P}.${K}`>
            : unknown[]
  ): string;
}

// t is asked on every call, so the t of an adapter keeps following the language
export function scoped<
  T extends (...args: never[]) => string,
  P extends GroupOf<Keys<SourceOf<T>>> | (string & {}),
>(t: T, prefix: Known<P, GroupOf<Keys<SourceOf<T>>>>): ScopedT<SourceOf<T>, P> {
  const ask = t as unknown as (key: string, params?: Params) => string;
  return ((key: string, params?: Params) => ask(`${prefix as string}.${key}`, params)) as ScopedT<
    SourceOf<T>,
    P
  >;
}
