import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  Action,
  Subject,
  createAnimalClassSchema,
  createCropSchema,
  createDoNotMixSchema,
  createFlagSchema,
  createIngredientSchema,
  createProblemSchema,
  createProtocolSchema,
  createSpeciesSchema,
  createSymptomSchema,
  cropStageSchema,
  dosePreviewSchema,
  flagListQuerySchema,
  ingredientListQuerySchema,
  problemListQuerySchema,
  protocolListQuerySchema,
  resolveFlagSchema,
  reviewProtocolSchema,
  setProblemSymptomsSchema,
  symptomListQuerySchema,
  updateAnimalClassSchema,
  updateCropSchema,
  updateCropStageSchema,
  updateIngredientSchema,
  updateProblemSchema,
  updateProtocolSchema,
  updateSpeciesSchema,
  updateSymptomSchema,
} from '@gdas/shared';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { ProblemsService } from './problems.service';
import { ProtocolsService } from './protocols.service';
import { ReferenceService } from './reference.service';

const pagedActive = z
  .object({
    q: z.string().trim().max(100).optional(),
    active: z.enum(['true', 'false', 'all']).default('true'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

class PagedActiveDto extends createZodDto(pagedActive) {}
class CreateCropDto extends createZodDto(createCropSchema) {}
class UpdateCropDto extends createZodDto(updateCropSchema) {}
class StageDto extends createZodDto(cropStageSchema) {}
class UpdateStageDto extends createZodDto(updateCropStageSchema) {}
class CreateSpeciesDto extends createZodDto(createSpeciesSchema) {}
class UpdateSpeciesDto extends createZodDto(updateSpeciesSchema) {}
class CreateClassDto extends createZodDto(createAnimalClassSchema) {}
class UpdateClassDto extends createZodDto(updateAnimalClassSchema) {}
class SymptomListDto extends createZodDto(symptomListQuerySchema) {}
class CreateSymptomDto extends createZodDto(createSymptomSchema) {}
class UpdateSymptomDto extends createZodDto(updateSymptomSchema) {}
class IngredientListDto extends createZodDto(ingredientListQuerySchema) {}
class CreateIngredientDto extends createZodDto(createIngredientSchema) {}
class UpdateIngredientDto extends createZodDto(updateIngredientSchema) {}
class MixDto extends createZodDto(createDoNotMixSchema) {}
class ProblemListDto extends createZodDto(problemListQuerySchema) {}
class CreateProblemDto extends createZodDto(createProblemSchema) {}
class UpdateProblemDto extends createZodDto(updateProblemSchema) {}
class ProblemSymptomsDto extends createZodDto(setProblemSymptomsSchema) {}
class ProtocolListDto extends createZodDto(protocolListQuerySchema) {}
class CreateProtocolDto extends createZodDto(createProtocolSchema) {}
class UpdateProtocolDto extends createZodDto(updateProtocolSchema) {}
class ReviewDto extends createZodDto(reviewProtocolSchema) {}
class DosePreviewDto extends createZodDto(dosePreviewSchema) {}
class FlagDto extends createZodDto(createFlagSchema) {}
class ResolveFlagDto extends createZodDto(resolveFlagSchema) {}
class FlagListDto extends createZodDto(flagListQuerySchema) {}

const KB = Subject.KnowledgeBase;

/**
 * The advisory knowledge base (docs/modules/advisory.md §2). Reading needs `Read` on the knowledge base (advisors can);
 * every change needs Create, Update or Delete, which only Admin and the Operations Manager hold.
 */
@Controller('advisory')
export class AdvisoryController {
  constructor(
    private readonly reference: ReferenceService,
    private readonly problems: ProblemsService,
    private readonly protocols: ProtocolsService,
  ) {}

  // ------------------------------------------------------------------------------------------------ crops and animals

  @Get('crops')
  @CheckAbility(Action.Read, KB)
  crops(@Query() q: PagedActiveDto) {
    return this.reference.listCrops(q);
  }
  @Post('crops')
  @CheckAbility(Action.Create, KB)
  createCrop(@Body() b: CreateCropDto) {
    return this.reference.createCrop(b);
  }
  @Patch('crops/:id')
  @CheckAbility(Action.Update, KB)
  updateCrop(@Param('id') id: string, @Body() b: UpdateCropDto) {
    return this.reference.updateCrop(id, b);
  }
  @Post('crops/:id/stages')
  @CheckAbility(Action.Update, KB)
  addStage(@Param('id') id: string, @Body() b: StageDto) {
    return this.reference.addStage(id, b);
  }
  @Patch('crop-stages/:id')
  @CheckAbility(Action.Update, KB)
  updateStage(@Param('id') id: string, @Body() b: UpdateStageDto) {
    return this.reference.updateStage(id, b);
  }
  @Delete('crop-stages/:id')
  @CheckAbility(Action.Delete, KB)
  deleteStage(@Param('id') id: string) {
    return this.reference.deleteStage(id);
  }

  @Get('species')
  @CheckAbility(Action.Read, KB)
  species(@Query() q: PagedActiveDto) {
    return this.reference.listSpecies(q);
  }
  @Post('species')
  @CheckAbility(Action.Create, KB)
  createSpecies(@Body() b: CreateSpeciesDto) {
    return this.reference.createSpecies(b);
  }
  @Patch('species/:id')
  @CheckAbility(Action.Update, KB)
  updateSpecies(@Param('id') id: string, @Body() b: UpdateSpeciesDto) {
    return this.reference.updateSpecies(id, b);
  }
  @Post('species/:id/classes')
  @CheckAbility(Action.Update, KB)
  addClass(@Param('id') id: string, @Body() b: CreateClassDto) {
    return this.reference.addClass(id, b);
  }
  @Patch('animal-classes/:id')
  @CheckAbility(Action.Update, KB)
  updateClass(@Param('id') id: string, @Body() b: UpdateClassDto) {
    return this.reference.updateClass(id, b);
  }
  @Delete('animal-classes/:id')
  @CheckAbility(Action.Delete, KB)
  deleteClass(@Param('id') id: string) {
    return this.reference.deleteClass(id);
  }

  // ------------------------------------------------------------------------------------------------ symptoms and problems

  @Get('symptoms')
  @CheckAbility(Action.Read, KB)
  symptoms(@Query() q: SymptomListDto) {
    return this.reference.listSymptoms(q);
  }
  @Post('symptoms')
  @CheckAbility(Action.Create, KB)
  createSymptom(@Body() b: CreateSymptomDto) {
    return this.reference.createSymptom(b);
  }
  @Patch('symptoms/:id')
  @CheckAbility(Action.Update, KB)
  updateSymptom(@Param('id') id: string, @Body() b: UpdateSymptomDto) {
    return this.reference.updateSymptom(id, b);
  }

  @Get('problems')
  @CheckAbility(Action.Read, KB)
  listProblems(@Query() q: ProblemListDto) {
    return this.problems.list(q);
  }
  @Post('problems')
  @CheckAbility(Action.Create, KB)
  createProblem(@Body() b: CreateProblemDto) {
    return this.problems.create(b);
  }
  @Get('problems/:id')
  @CheckAbility(Action.Read, KB)
  getProblem(@Param('id') id: string) {
    return this.problems.get(id);
  }
  @Patch('problems/:id')
  @CheckAbility(Action.Update, KB)
  updateProblem(@Param('id') id: string, @Body() b: UpdateProblemDto) {
    return this.problems.update(id, b);
  }
  @Put('problems/:id/symptoms')
  @CheckAbility(Action.Update, KB)
  setSymptoms(@Param('id') id: string, @Body() b: ProblemSymptomsDto) {
    return this.problems.setSymptoms(id, b.symptoms);
  }

  // ------------------------------------------------------------------------------------------------ ingredients

  @Get('ingredients')
  @CheckAbility(Action.Read, KB)
  ingredients(@Query() q: IngredientListDto) {
    return this.reference.listIngredients(q);
  }
  @Post('ingredients')
  @CheckAbility(Action.Create, KB)
  createIngredient(@Body() b: CreateIngredientDto) {
    return this.reference.createIngredient(b);
  }
  @Patch('ingredients/:id')
  @CheckAbility(Action.Update, KB)
  updateIngredient(@Param('id') id: string, @Body() b: UpdateIngredientDto) {
    return this.reference.updateIngredient(id, b);
  }
  @Get('do-not-mix')
  @CheckAbility(Action.Read, KB)
  doNotMix() {
    return this.reference.listDoNotMix();
  }
  @Post('do-not-mix')
  @CheckAbility(Action.Create, KB)
  createDoNotMix(@Body() b: MixDto) {
    return this.reference.createDoNotMix(b);
  }
  @Delete('do-not-mix/:id')
  @CheckAbility(Action.Delete, KB)
  deleteDoNotMix(@Param('id') id: string) {
    return this.reference.deleteDoNotMix(id);
  }

  // ------------------------------------------------------------------------------------------------ protocols

  @Get('protocols')
  @CheckAbility(Action.Read, KB)
  listProtocols(@Query() q: ProtocolListDto) {
    return this.protocols.list(q);
  }
  @Post('protocols')
  @CheckAbility(Action.Create, KB)
  createProtocol(@Body() b: CreateProtocolDto, @Req() req: AuthedRequest) {
    return this.protocols.create(b, req.user!);
  }
  /** Works something out, saves nothing: so 200, not 201. */
  @Post(['protocols/dose-preview', 'calc/dose'])
  @HttpCode(200)
  @CheckAbility(Action.Read, KB)
  dosePreview(@Body() b: DosePreviewDto) {
    return this.protocols.dosePreview(b);
  }
  @Get('protocols/:id')
  @CheckAbility(Action.Read, KB)
  getProtocol(@Param('id') id: string) {
    return this.protocols.get(id);
  }
  @Patch('protocols/:id')
  @CheckAbility(Action.Update, KB)
  updateProtocol(@Param('id') id: string, @Body() b: UpdateProtocolDto, @Req() req: AuthedRequest) {
    return this.protocols.update(id, b, req.user!);
  }
  @Get('protocols/:id/revisions')
  @CheckAbility(Action.Update, KB)
  revisions(@Param('id') id: string) {
    return this.protocols.revisions(id);
  }
  @Post('protocols/:id/review')
  @CheckAbility(Action.Update, KB)
  review(@Param('id') id: string, @Body() b: ReviewDto, @Req() req: AuthedRequest) {
    return this.protocols.review(id, b.note, req.user!);
  }

  // ------------------------------------------------------------------------------------------------ flags and review queue

  @Post('flags')
  @CheckAbility(Action.Read, KB)
  raiseFlag(@Body() b: FlagDto, @Req() req: AuthedRequest) {
    return this.protocols.raiseFlag(b, req.user!);
  }
  @Get('flags')
  @CheckAbility(Action.Update, KB)
  flags(@Query() q: FlagListDto) {
    return this.protocols.listFlags(q);
  }
  @Post('flags/:id/resolve')
  @CheckAbility(Action.Update, KB)
  resolveFlag(@Param('id') id: string, @Body() b: ResolveFlagDto, @Req() req: AuthedRequest) {
    return this.protocols.resolveFlag(id, b, req.user!);
  }
  @Get('review-queue')
  @CheckAbility(Action.Update, KB)
  reviewQueue() {
    return this.protocols.reviewQueue();
  }
}
