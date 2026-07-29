import { Request, Response } from "express";
import * as incidentsService from "../services/incidentsService";

export async function getIncidentsForService(req: Request, res: Response): Promise<void> {
  const { serviceId } = req.params;
  const incidents = await incidentsService.getIncidentsForService(serviceId);
  res.json(incidents);
}
