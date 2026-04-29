const express = require('express');
const { body } = require('express-validator');
const {
  addRepository,
  listRepositories,
  getRepository,
  reanalyzeRepository,
  deleteRepository,
  getAnalysisStatus,
  getHealthHistory,
} = require('../controllers/repoController');
const { authenticate } = require('../middleware/auth');
const { analysisLimiter } = require('../middleware/rateLimiter');

const router = express.Router();
router.use(authenticate);

router.get('/', listRepositories);
router.post(
  '/',
  analysisLimiter,
  [body('github_url').isURL().withMessage('Valid GitHub URL required')],
  addRepository
);
router.get('/:id', getRepository);
router.get('/:id/status', getAnalysisStatus);
router.get('/:id/history', getHealthHistory);          // ← WOW FEATURE C
router.post('/:id/analyze', analysisLimiter, reanalyzeRepository);
router.delete('/:id', deleteRepository);

module.exports = router;
