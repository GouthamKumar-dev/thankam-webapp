import {
  IsInt,
  IsString,
  IsUUID,
  Max,
  Min,
  MinLength,
  registerDecorator,
  type ValidationOptions,
} from 'class-validator';

function IsNonBlankMinLength(min: number, options?: ValidationOptions) {
  return function (target: object, propertyName: string) {
    registerDecorator({
      name: 'isNonBlankMinLength',
      target: target.constructor,
      propertyName,
      constraints: [min],
      options: {
        message: `${propertyName} must contain at least ${min} non-whitespace characters`,
        ...options,
      },
      validator: {
        validate(value: unknown) {
          return typeof value === 'string' && value.trim().length >= min;
        },
      },
    });
  };
}

export class RejectAgreementDto {
  @IsUUID('all')
  agreementId!: string;

  @IsInt()
  @Min(1)
  @Max(2147483647)
  commercialVersion!: number;

  @IsString()
  @MinLength(3)
  @IsNonBlankMinLength(3)
  reason!: string;
}

