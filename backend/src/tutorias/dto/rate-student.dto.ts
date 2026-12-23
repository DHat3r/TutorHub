import { IsInt, Max, Min } from 'class-validator';

export class RateStudentDto {
  @IsInt()
  studentId: number;

  @IsInt()
  @Min(1)
  @Max(5)
  rating: number;
}
