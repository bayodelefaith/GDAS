import { type ArgumentMetadata, Injectable, type PipeTransform } from '@nestjs/common';
import { ErrorCode } from '@gdas/shared';
import type { z } from 'zod';
import { AppError } from './app-error';

/**
 * Turns a Zod schema (from @gdas/shared) into a class usable as a Nest parameter type:
 *   `create(@Body() body: CreateThingDto)` where `class CreateThingDto extends createZodDto(schema) {}`.
 * The global ZodValidationPipe validates it. Schemas should be `.strict()` so unknown fields are rejected.
 */
export function createZodDto<T extends z.ZodType>(schema: T) {
  class ZodDto {
    static readonly schema = schema;
  }
  return ZodDto as unknown as { new (): z.infer<T>; readonly schema: T };
}

interface ZodDtoClass {
  schema?: z.ZodType;
}

@Injectable()
export class ZodValidationPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    const schema = (metadata.metatype as ZodDtoClass | undefined)?.schema;
    if (!schema || typeof schema.safeParse !== 'function') return value;

    const result = schema.safeParse(value);
    if (result.success) return result.data;

    throw new AppError(ErrorCode.VALIDATION_FAILED, 'Some fields are missing or not valid.', {
      issues: result.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      })),
    });
  }
}
