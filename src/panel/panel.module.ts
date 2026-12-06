import { Module } from '@nestjs/common';
import { PanelController } from './panel.controller.js';

@Module({ controllers: [PanelController] })
export class PanelModule {}
