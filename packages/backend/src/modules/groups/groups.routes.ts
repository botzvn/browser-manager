import { Router } from 'express';

import { asyncHandler } from '../../utils/http.js';
import { groupsRepository } from '../../context.js';

import type { GroupRequest, GroupResponse } from './groups.interface.js';


const router = Router();

router.get(
  '/',
  asyncHandler<GroupRequest, GroupResponse>(async (_req, res) => {
    const groups = await groupsRepository.list();
    const uncategorized = await groupsRepository.getUncategorizedCount();

    res.json({ groups, uncategorized });
  }),
);

router.post(
  '/',
  asyncHandler<GroupRequest, GroupResponse>(async (req, res) => {
    if (!req.body.name) {
      return res.status(400).json({ error: 'Group name is required' });
    }

    const group = await groupsRepository.create(req.body);

    return res.status(201).json(group);
  }),
);

router.put(
  '/:id',
  asyncHandler<GroupRequest, GroupResponse>(async (req, res) => {
    const id = req.params.id;
    if (!id) return res.status(400).json({ error: 'Group id is required' });

    const success = await groupsRepository.update(id, req.body);
    if (!success) {
      return res.status(404).json({ error: 'Group not found' });
    }

    return res.json({ success: true });
  }),
);

router.delete(
  '/:id',
  asyncHandler<GroupRequest, GroupResponse>(async (req, res) => {
    const id = req.params.id;
    if (!id) return res.status(400).json({ error: 'Group id is required' });

    const success = await groupsRepository.delete(id);
    if (!success) {
      return res.status(404).json({ error: 'Group not found' });
    }

    return res.json({ success: true });
  }),
);


export default router;
