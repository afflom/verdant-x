declare module 'logic-solver' {
  export type Formula = string | { readonly _brand: 'LogicFormula' };
  export type Bits = { readonly _brand: 'LogicBits' };

  export interface Solution {
    getTrueVars(): string[];
    getMap(): Record<string, boolean>;
    evaluate(formula: Formula): boolean;
    evaluate(bits: Bits): number;
  }

  export class Solver {
    constructor();
    require(...formulas: Formula[]): void;
    forbid(...formulas: Formula[]): void;
    solve(): Solution | null;
    solveAssuming(...formulas: Formula[]): Solution | null;
    minimizeWeightedSum(
      initialSolution: Solution,
      terms: Formula[],
      weights: number[],
      options?: { progress?: (sol: Solution) => void },
    ): Solution;
    maximizeWeightedSum(
      initialSolution: Solution,
      terms: Formula[],
      weights: number[],
      options?: { progress?: (sol: Solution) => void },
    ): Solution;
  }

  export function and(...formulas: Formula[]): Formula;
  export function or(...formulas: Formula[]): Formula;
  export function not(formula: Formula): Formula;
  export function xor(a: Formula, b: Formula): Formula;
  export function implies(a: Formula, b: Formula): Formula;
  export function equiv(a: Formula, b: Formula): Formula;
  export function exactlyOne(...formulas: Formula[]): Formula;
  export function atMostOne(...formulas: Formula[]): Formula;
  export function constantBits(value: number): Bits;
  export function sum(...terms: Array<Formula | Bits>): Bits;
  export function greaterThan(a: Bits, b: Bits): Formula;
  export function greaterThanOrEqual(a: Bits, b: Bits): Formula;
  export function lessThan(a: Bits, b: Bits): Formula;
  export function lessThanOrEqual(a: Bits, b: Bits): Formula;
  export function equalBits(a: Bits, b: Bits): Formula;

  const Logic: {
    Solver: typeof Solver;
    and: typeof and;
    or: typeof or;
    not: typeof not;
    xor: typeof xor;
    implies: typeof implies;
    equiv: typeof equiv;
    exactlyOne: typeof exactlyOne;
    atMostOne: typeof atMostOne;
    constantBits: typeof constantBits;
    sum: typeof sum;
    greaterThan: typeof greaterThan;
    greaterThanOrEqual: typeof greaterThanOrEqual;
    lessThan: typeof lessThan;
    lessThanOrEqual: typeof lessThanOrEqual;
    equalBits: typeof equalBits;
  };

  export default Logic;
}
