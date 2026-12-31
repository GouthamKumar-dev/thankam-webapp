import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { Roles } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ItemQueryDto } from './dto/item-query.dto';
import { CreateItemDto } from './dto/create-item.dto';
import { UpdateItemDto } from './dto/update-item.dto';
import { ItemAliasDto } from './dto/item-alias.dto';
import { ItemSecondaryCategoryDto } from './dto/item-secondary-category.dto';
import { ItemsService } from './items.service';

@Controller('items')
@UseGuards(JwtAuthGuard, RolesGuard)
export class ItemsController {
  constructor(private readonly itemsService: ItemsService) {}

  @Post()
  @Roles(Role.ADMIN)
  create(@Body() dto: CreateItemDto) {
    return this.itemsService.create(dto);
  }

  @Get('search')
  search(@Query() query: ItemQueryDto) {
    return this.itemsService.findAll(query);
  }

  @Get()
  findAll(@Query() query: ItemQueryDto) {
    return this.itemsService.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.itemsService.findOne(id);
  }

  @Patch(':id')
  @Roles(Role.ADMIN)
  update(@Param('id') id: string, @Body() dto: UpdateItemDto) {
    return this.itemsService.update(id, dto);
  }

  @Post(':id/aliases')
  @Roles(Role.ADMIN)
  addAlias(@Param('id') id: string, @Body() dto: ItemAliasDto) {
    return this.itemsService.addAlias(id, dto.alias);
  }

  @Delete(':id/aliases/:aliasId')
  @Roles(Role.ADMIN)
  removeAlias(@Param('id') id: string, @Param('aliasId') aliasId: string) {
    return this.itemsService.removeAlias(id, aliasId);
  }

  @Post(':id/secondary-categories')
  @Roles(Role.ADMIN)
  addSecondaryCategory(
    @Param('id') id: string,
    @Body() dto: ItemSecondaryCategoryDto,
  ) {
    return this.itemsService.addSecondaryCategory(id, dto.categoryId);
  }

  @Delete(':id/secondary-categories/:categoryId')
  @Roles(Role.ADMIN)
  removeSecondaryCategory(
    @Param('id') id: string,
    @Param('categoryId') categoryId: string,
  ) {
    return this.itemsService.removeSecondaryCategory(id, categoryId);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  remove(@Param('id') id: string) {
    return this.itemsService.remove(id);
  }
}
