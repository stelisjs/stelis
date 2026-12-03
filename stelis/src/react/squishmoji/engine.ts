import type { SquishExpression, SquishShape } from "./catalog.js";
import {
  blendExpression,
  expressionPose,
  type Eye,
  type ExpressionPose,
} from "./expressions.js";
import { fitEyesToShape } from "./face.js";
import { blendOutlines, shapeOutline, type ShapeOutline } from "./shapes.js";
import { bodyPath, type SquishFrame } from "./svg.js";

const SHAPE_SECONDS = 0.45;
const EXPRESSION_SECONDS = 0.28;

const ease = (value: number) => 1 - (1 - Math.min(1, Math.max(0, value))) ** 4;

export interface Gaze {
  lid: number;
  x: number;
  y: number;
}

interface Transition<T> {
  from: T;
  to: T;
  started: number;
}

export class SquishEngine {
  #shape: SquishShape;
  #expression: SquishExpression;
  #shapeChange: Transition<ShapeOutline> | undefined;
  #expressionChange: Transition<ExpressionPose> | undefined;
  #restingBody: string | undefined;

  constructor(shape: SquishShape, expression: SquishExpression) {
    this.#shape = shape;
    this.#expression = expression;
  }

  isBusy(time: number): boolean {
    return (
      (this.#shapeChange !== undefined &&
        time < this.#shapeChange.started + SHAPE_SECONDS) ||
      (this.#expressionChange !== undefined &&
        time < this.#expressionChange.started + EXPRESSION_SECONDS)
    );
  }

  setShape(shape: SquishShape, time: number): void {
    if (shape === this.#shape) {
      return;
    }
    this.#shapeChange = {
      from: this.#outlineAt(time),
      to: shapeOutline(shape),
      started: time,
    };
    this.#shape = shape;
    this.#restingBody = undefined;
  }

  setExpression(expression: SquishExpression, time: number): void {
    if (expression === this.#expression) {
      return;
    }
    this.#expressionChange = {
      from: this.#poseAt(time),
      to: expressionPose(expression),
      started: time,
    };
    this.#expression = expression;
  }

  frame(time: number, gaze?: Gaze): SquishFrame {
    const outline = this.#outlineAt(time);
    const pose = this.#poseAt(time);
    const eyes = [pose.left, pose.right].map((eye) => {
      const matrix = [...eye.matrix] as Eye["matrix"];
      if (gaze) {
        matrix[3] *= gaze.lid;
        matrix[4] += gaze.x;
        matrix[5] += gaze.y;
      }
      return { ...eye, matrix };
    });
    const body = this.#shapeChange
      ? bodyPath(outline)
      : (this.#restingBody ??= bodyPath(outline));
    return { body, eyes: fitEyesToShape(outline, eyes) };
  }

  #outlineAt(time: number): ShapeOutline {
    const change = this.#shapeChange;
    if (!change || time >= change.started + SHAPE_SECONDS) {
      this.#shapeChange = undefined;
      return shapeOutline(this.#shape);
    }
    return blendOutlines(
      change.from,
      change.to,
      ease((time - change.started) / SHAPE_SECONDS),
    );
  }

  #poseAt(time: number): ExpressionPose {
    const change = this.#expressionChange;
    if (!change || time >= change.started + EXPRESSION_SECONDS) {
      this.#expressionChange = undefined;
      return expressionPose(this.#expression);
    }
    return blendExpression(
      change.from,
      change.to,
      ease((time - change.started) / EXPRESSION_SECONDS),
    );
  }
}
