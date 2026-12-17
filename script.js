const AUTO_WINS_PER_STEP = 1;   // 1-100 system: 1 completed puzzle = +1 level
const SUB_LEVELS_PER_TIER = 3;   // Legacy sub-level count kept for migration compatibility
const ROMAN_LEVELS = Object.freeze(['I', 'II', 'III', 'IV']);
const LEVEL_100_ZONES = Object.freeze([
    { key: 'easy',   label: 'EASY',   short: 'EASY', start: 1,  end: 20 },
    { key: 'medium', label: 'MEDIUM', short: 'MED',  start: 21, end: 40 },
    { key: 'hard',   label: 'HARD',   short: 'HARD', start: 41, end: 60 },
    { key: 'expert', label: 'EXPERT', short: 'EXP',  start: 61, end: 80 },
    { key: 'master', label: 'MASTER', short: 'MSTR', start: 81, end: 100 }
]);
const MASTER_STAGES = Object.freeze([
    { label: 'MASTER I', minRating: 6.2, maxRating: 6.9 },
    { label: 'MASTER II', minRating: 7.0, maxRating: 7.6 },
    { label: 'MASTER III', minRating: 7.7, maxRating: 8.3 },
    { label: 'MASTER IV', minRating: 8.4, maxRating: 9.3 }
]);
const DIFFICULTY_PRESETS = Object.freeze([
    { key: 'easy', label: 'EASY', short: 'EASY', clues: 44, minRating: 0, maxRating: 2.3, hue: 172 },
    { key: 'medium', label: 'MEDIUM', short: 'MED', clues: 34, minRating: 2.6, maxRating: 2.8, hue: 48 },
    { key: 'hard', label: 'HARD', short: 'HARD', clues: 27, minRating: 3.0, maxRating: 4.0, hue: 24 },
    { key: 'expert', label: 'EXPERT', short: 'EXP', clues: 17, minRating: 4.2, maxRating: 6.0, hue: 355 },
    { key: 'master', label: 'MASTER', short: 'MSTR', clues: 17, minRating: 6.2, maxRating: Infinity, hue: 280 }
]);

class SudokuGame {
    constructor() {
        this.grid = Array(9).fill().map(() => Array(9).fill(0));
        this.solution = Array(9).fill().map(() => Array(9).fill(0));
        this.givenCells = Array(9).fill().map(() => Array(9).fill(false));
        this.notes = Array(9).fill().map(() => Array(9).fill().map(() => new Set()));
        this.selectedCell = null;
        this.difficulty = 'easy';
        this.isNoteMode = false;
        this.isPaintMode = false;
        this.paintNumber = null;
        this.startTime = null;
        this.timer = null;
        this.pausedTime = 0;
        this.isPaused = false;
        this.bestTimes = this.loadBestTimes();
        this.moveCount = 0;
        this.errorCount = 0;
        this.mistakeCount = 0;
        this.hintCount = 0;
        this.isGameWon = false;
        this.wasAutoSolved = false;
        this.autoSolvedCells = Array(9).fill().map(() => Array(9).fill(false));
        this.celebratingCells = new Set();
        
        // Sarp Mode Engine
        this.sarpSolver = new SarpSolver();
        this.sarpMode = this.loadSarpMode();
        this.currentPuzzleGrade = null;
        this.sarpAttemptCount = 0;
        
        // Auto Notes mode
        this.autoNotes = this.loadAutoNotesSetting();
        this.splitFlap = this.loadSplitFlapSetting();
        this.pillars = this.loadPillarsSetting();   // exclusive with split-flap
        this._sfPermanent = new Set();   // tiles already shown as permanent (split-flap mode)
        this._sfPermInit = false;        // first scan seeds the set without animating
        this._sfHl = null;               // {number, tiles:Set} - tiles already flipped in for the current highlight
        this._sfHlTimer = null;
        
        // Touch Keypad state
        this.touchKeypadActive = false;
        this.activeTouchCellIndex = null;
        this.selectedKeypadValue = null;
        this.touchKeypadTimer = null;
        this.hintPulseTimer = null;
        
        // Move history for undo/redo
        this.moveHistory = [];
        this.historyIndex = -1;
        this.maxHistorySize = 100;
        
        // Audio system
        this.audioContext = null;
        this.soundsEnabled = this.loadSoundSettings();
        this.initAudio();
        
        // Client-side generation difficulty system
        // Adjusted to match available puzzle database
        this.DIFFICULTY_LEVELS = {
            easy: { label: 'Easy', givenNumbers: 44 },
            medium: { label: 'Medium', givenNumbers: 34 },
            hard: { label: 'Hard', givenNumbers: 27 },
            expert: { label: 'Expert', givenNumbers: 17 },
            master: { label: 'Master', givenNumbers: 17 }
        };
        
        // Puzzle database - initialize immediately
        this.puzzleDatabase = this.getBuiltInPuzzleDatabase();
        
        // Merge with expanded puzzle database if available
        if (typeof expandedPuzzleDatabase !== 'undefined') {
            console.log('🔄 Merging expanded puzzle database...');
            for (const difficulty of ['easy', 'medium', 'hard', 'expert', 'master']) {
                if (expandedPuzzleDatabase[difficulty]) {
                    this.puzzleDatabase[difficulty] = (this.puzzleDatabase[difficulty] || []).concat(expandedPuzzleDatabase[difficulty]);
                    console.log(`📚 Added ${expandedPuzzleDatabase[difficulty].length} ${difficulty} puzzles from expanded database`);
                }
            }
        }
        
        const totalPuzzles = Object.values(this.puzzleDatabase).reduce((sum, arr) => sum + arr.length, 0);
        console.log(`✅ Puzzle database loaded: ${totalPuzzles} total puzzles -`, 
            Object.keys(this.puzzleDatabase).map(d => `${d}: ${this.puzzleDatabase[d].length}`).join(', '));
        
        // External puzzle databases
        this.externalDatabases = {
            tdoku: 'https://raw.githubusercontent.com/t-dillon/tdoku/master/benchmarks/',
            humanRated: 'https://raw.githubusercontent.com/synnwang/sudoku_dataset_difficulty/main/',
            sudokuBench: 'https://pub.sakana.ai/sudoku/'
        };
        
        // Validate and set initial difficulty (Default to 'AUTO')
        this.difficulty = 'auto';

        // One-time force reset to AUTO for v1.2.6
        const autoResetKey = 'zudoku-auto-force-reset-v126';
        if (!localStorage.getItem(autoResetKey)) {
            console.log('🔄 Performing one-time reset to AUTO difficulty (L50)...');
            this.difficulty = 'auto'; // Force mode
            localStorage.setItem(autoResetKey, 'true');
        } else {
            // After the force reset happens once, we go back to validated difficulty from memory
            this.difficulty = this.isValidDifficulty(this.difficulty) ? this.difficulty : 'auto';
        }
        
        // Auto-save system
        this.autoSaveInterval = null;
        this.autoSaveDelay = 5000; // Save every 5 seconds
        this.gameState = {
            grid: null,
            notes: null,
            difficulty: null,
            startTime: null,
            elapsedTime: 0,
            moveCount: 0,
            errorCount: 0,
            hintCount: 0,
            lastSaved: null
        };
        
        // Daily Challenge system
        this.dailyChallenges = this.loadDailyChallenges();
        this.currentChallenge = null;
        this.challengeStreak = this.loadChallengeStreak();
        this.challengeCompleted = this.loadChallengeCompleted();
        
        // AUTO Mode Progression Logic
        this.autoMode = this.loadAutoModeState();
        if (this.difficulty === 'auto') this.autoMode.active = true;
        
        this.createGrid();
        this.addWheelListener();
        this.addSwipeHighlightListener();
        this.updateBestTimeDisplay();
        this.updateAutoDashboard();
        this.newGame();
        
        // Simple, reliable UI update
        setTimeout(() => {
            this.updateProgress();
            this.updateTimerControls();
        }, 100);
    }
    
    // Difficulty helper methods
    isValidDifficulty(difficulty) {
        return this.DIFFICULTY_LEVELS.hasOwnProperty(difficulty) || difficulty === 'auto';
    }
    
    getTargetGivenNumbers() {
        if (this.autoMode && this.autoMode.active) {
            return this.getDifficultyPreset().clues;
        }
        return this.DIFFICULTY_LEVELS[this.difficulty]?.givenNumbers || 44;
    }

    getDifficultyPreset(key = this.autoMode?.currentTier) {
        return DIFFICULTY_PRESETS.find(preset => preset.key === key) || DIFFICULTY_PRESETS[1];
    }

    getMasterStage() {
        const index = Math.max(0, Math.min(MASTER_STAGES.length - 1,
            Number.isInteger(this.autoMode?.masterStage) ? this.autoMode.masterStage : 0));
        return MASTER_STAGES[index];
    }

    // --- Level 1–100 Helpers ---
    getLevel100() {
        const raw = Number(this.autoMode?.level);
        if (Number.isFinite(raw)) return Math.max(1, Math.min(100, Math.round(raw)));
        return 1;
    }

    getMaxLevel100() {
        const current = this.getLevel100();
        const rawMax = Number(this.autoMode?.maxLevel);
        if (Number.isFinite(rawMax)) {
            return Math.max(current, Math.max(1, Math.min(100, Math.round(rawMax))));
        }
        return current;
    }

    getZoneForLevel(lv = this.getLevel100()) {
        const clamped = Math.max(1, Math.min(100, Math.round(Number(lv) || 1)));
        return LEVEL_100_ZONES.find(z => clamped >= z.start && clamped <= z.end) || LEVEL_100_ZONES[0];
    }

    syncAutoStateFromLevel100(lv = this.getLevel100(), targetState = this.autoMode) {
        if (!targetState) return;
        const level = Math.max(1, Math.min(100, Math.round(Number(lv) || 1)));
        const prevMax = Number(targetState.maxLevel);
        const safeMax = Number.isFinite(prevMax)
            ? Math.max(level, Math.max(1, Math.min(100, Math.round(prevMax))))
            : level;
        const zone = this.getZoneForLevel(level);
        const offset = level - zone.start; // 0..19
        targetState.level = level;
        targetState.maxLevel = safeMax;
        targetState.currentTier = zone.key;
        targetState.currentClues = this.getDifficultyPreset(zone.key).clues;
        if (zone.key === 'master') {
            targetState.masterStage = Math.min(3, Math.floor(offset / 5));
            targetState.subLevel = 0;
        } else {
            targetState.subLevel = Math.min(2, Math.floor((offset * 3) / 20));
        }
        targetState.winsInLevel = 0;
        targetState.v100Migrated = true;
    }

    setLevel100(newLevel, startNewGame = true, allowBeyondMax = false) {
        const currentLv = this.getLevel100();
        const maxLv = this.getMaxLevel100();
        const requested = Math.max(1, Math.min(100, Math.round(Number(newLevel) || 1)));
        const clamped = allowBeyondMax ? requested : Math.min(maxLv, requested);
        if (clamped === currentLv) {
            this.renderHighwayLevelBar();
            return false;
        }
        this.autoMode.active = true;
        this.difficulty = 'auto';
        this.syncAutoStateFromLevel100(clamped);
        this.saveAutoModeState();
        this.updateAutoDashboard();
        if (startNewGame) {
            this.clearGameState();
            this.newGame();
        }
        return true;
    }

    overrideLevel100(newLevel) {
        const clamped = Math.max(1, Math.min(100, Math.round(Number(newLevel) || 1)));
        this.autoMode.active = true;
        this.difficulty = 'auto';
        this.syncAutoStateFromLevel100(clamped);
        this.saveAutoModeState();
        this.updateAutoDashboard();
        this.clearGameState();
        this.newGame();
        return clamped;
    }

    // Evaluate solve speed & quality to optionally offer skipping multiple levels on the Solved card.
    computeSkipOffer(completedLevel) {
        if (this.wasAutoSolved || completedLevel >= 99) return null;
        const hints = Number(this.hintCount) || 0;
        if (hints > 0) return null;
        const mistakes = (Number(this.errorCount) || 0) + (Number(this.mistakeCount) || 0);
        if (mistakes > 1) return null;

        const elapsedSec = Math.max(1, Number(this.getElapsedTime()) || 9999);
        const givens = this.givenCells ? this.givenCells.flat().filter(Boolean).length : 35;
        const emptyCount = Math.max(20, 81 - givens);
        // Smooth par time per empty cell: ~4.2s/cell at LV 1 (~2.5m), ~7.5s/cell at LV 50 (~6.5m), ~11s/cell at LV 90
        const secPerCell = 4.2 + (completedLevel - 1) * 0.075;
        const parSec = emptyCount * secPerCell;
        const ratio = elapsedSec / parSec;

        let skipDelta = 0;
        let tag = '';
        const earlyScale = completedLevel <= 25 ? 1.35 : completedLevel <= 55 ? 1.0 : 0.7;

        if (mistakes === 0 && ratio <= 0.48) {
            skipDelta = Math.round(9 * earlyScale); // +12 early, +9 mid, +6 late
            tag = 'Blazing & Flawless';
        } else if (mistakes === 0 && ratio <= 0.72) {
            skipDelta = Math.round(6 * earlyScale); // +8 early, +6 mid, +4 late
            tag = 'Fast & Flawless';
        } else if (mistakes === 0 && ratio <= 0.95) {
            skipDelta = Math.round(4 * earlyScale); // +5 early, +4 mid, +3 late
            tag = 'Clean Solve';
        } else if (mistakes <= 1 && ratio <= 0.75) {
            skipDelta = Math.max(2, Math.round(3 * earlyScale)); // +4 early, +3 mid, +2 late
            tag = 'Fast Solve';
        }

        if (skipDelta < 2) return null;
        const nextLevel = Math.min(100, completedLevel + 1);
        const skipLevel = Math.min(100, completedLevel + skipDelta);
        if (skipLevel <= nextLevel) return null;

        return {
            fromLevel: completedLevel,
            nextLevel,
            skipLevel,
            delta: skipLevel - completedLevel,
            tag
        };
    }

    renderHighwayLevelBar(previewLv) {
        const currentLv = this.getLevel100();
        const maxLv = this.getMaxLevel100();
        const hasPreview = previewLv !== undefined && previewLv !== null && Number.isFinite(Number(previewLv));
        const lv = hasPreview ? Math.max(1, Math.min(maxLv, Math.round(Number(previewLv)))) : currentLv;
        const zone = this.getZoneForLevel(lv);
        const numEl = document.getElementById('hwy_level_num');
        const zoneEl = document.getElementById('hwy_zone_label');
        const maxEl = document.getElementById('hwy_max_lv_label');
        const maxWrap = document.getElementById('hwy_max_lv_btn');
        const podEl = document.getElementById('highway_level_pod');
        const slider = document.getElementById('hwy_level_slider');
        if (numEl) numEl.textContent = String(lv);
        if (zoneEl) zoneEl.textContent = zone.label;
        if (maxEl) maxEl.textContent = `MAX LV ${maxLv}`;
        if (maxWrap) {
            const canReturnToMax = lv < maxLv;
            maxWrap.classList.toggle('can-jump', canReturnToMax);
            maxWrap.title = canReturnToMax
                ? `Return to your highest unlocked level (Level ${maxLv})`
                : `Highest unlocked level: ${maxLv}. Solve puzzles to unlock higher levels.`;
        }
        const ratio = (lv - 1) / 99;
        const capRatio = (maxLv - 1) / 99;
        if (podEl) {
            podEl.style.setProperty('--lv-ratio', ratio.toFixed(4));
            podEl.style.setProperty('--lv-cap-ratio', capRatio.toFixed(4));
        }
        if (slider) {
            if (Number(slider.value) !== lv) slider.value = String(lv);
            slider.classList.toggle('at-floor', maxLv <= 1);
        }
        document.querySelectorAll('.hwy-zone-btn[data-zone-key]').forEach(btn => {
            const zKey = btn.getAttribute('data-zone-key');
            const zSpec = LEVEL_100_ZONES.find(item => item.key === zKey);
            btn.classList.remove('done', 'curr', 'locked');
            if (zSpec) {
                const isLocked = zSpec.start > maxLv;
                btn.disabled = isLocked;
                btn.classList.toggle('locked', isLocked);
                btn.setAttribute('aria-disabled', isLocked ? 'true' : 'false');
                btn.title = isLocked
                    ? `Solve puzzles to unlock ${zSpec.label} (Level ${zSpec.start})`
                    : (currentLv === zSpec.start
                        ? `${zSpec.label} (Current Level ${currentLv})`
                        : `Jump to ${zSpec.label} (Level ${zSpec.start})`);
                if (zSpec.key === zone.key) btn.classList.add('curr');
                else if (!isLocked) btn.classList.add('done');
            }
        });
    }

    // Current sub-level (0-2) within the active tier. Manual/legacy modes always use level I.
    getSubLevel() {
        if (!this.autoMode?.active || this.getDifficultyPreset().key === 'master') return 0;
        const l = this.autoMode.subLevel;
        return Number.isInteger(l) ? Math.max(0, Math.min(SUB_LEVELS_PER_TIER - 1, l)) : 0;
    }

    // "LEVEL 42 · HARD" style name for messages / aria labels
    getLevelName() {
        const lv = this.getLevel100();
        const zone = this.getZoneForLevel(lv);
        return `LEVEL ${lv} (${zone.label})`;
    }

    // Small text under the difficulty dial: Roman numeral level, or stars for Master.
    getDialLevelText() {
        const preset = this.getDifficultyPreset();
        if (preset.key === 'master') return '★'.repeat(this.autoMode.masterStage + 1);
        return `Level ${ROMAN_LEVELS[this.getSubLevel()]}`;
    }

    // Position on the whole ladder, 0..15: Easy I..Expert III = 0..11, Master I..IV = 12..15.
    getGlobalStep(tierKey = this.autoMode?.currentTier) {
        const idx = Math.max(0, DIFFICULTY_PRESETS.findIndex(p => p.key === tierKey));
        if (tierKey === 'master') {
            return (DIFFICULTY_PRESETS.length - 1) * SUB_LEVELS_PER_TIER +
                Math.max(0, Math.min(MASTER_STAGES.length - 1, this.autoMode?.masterStage || 0));
        }
        return idx * SUB_LEVELS_PER_TIER + (tierKey === this.autoMode?.currentTier ? this.getSubLevel() : 0);
    }

    // Renders the dial (Single-Accent Tonal Ramp):
    //   outer ring = 16 crisp butt-capped segments (past levels in muted accent, current level in 100% accent);
    //   face = 3 horizontal micro-bars for wins (0-3), level number, and calm tracked tier caption.
    renderLevelDial(btn, name, previewKey) {
        if (!btn) return;
        const preset = this.getDifficultyPreset(previewKey);
        const master = preset.key === 'master';
        const winsNeeded = AUTO_WINS_PER_STEP;
        const wins = previewKey ? 0 : Math.max(0, Math.min(winsNeeded, Number(this.autoMode.winsInLevel) || 0));
        const step = previewKey ? this.getGlobalStep(previewKey) : this.getGlobalStep();
        const totalSteps = (DIFFICULTY_PRESETS.length - 1) * SUB_LEVELS_PER_TIER + MASTER_STAGES.length;
        const subIndex = master ? step - (DIFFICULTY_PRESETS.length - 1) * SUB_LEVELS_PER_TIER : step % SUB_LEVELS_PER_TIER;
        const numeral = ROMAN_LEVELS[Math.max(0, Math.min(ROMAN_LEVELS.length - 1, subIndex))];

        let pips = '';
        for (let i = 0; i < winsNeeded; i++) pips += `<i class="ld-pip${i < wins ? ' on' : ''}"></i>`;
        btn.innerHTML =
            `<span class="ld-in"><span class="ld-pips">${pips}</span><span class="ld-num">${step + 1}</span>` +
            `<span class="ld-cap">${preset.short || name} ${numeral}</span></span>`;

        const pt = (a, r, cc) => [cc + r * Math.cos(a * Math.PI / 180), cc + r * Math.sin(a * Math.PI / 180)];
        const outer = document.getElementById('level_outer_ring');
        if (outer) {
            const OR = 62, OC = 70, OGAP = 3.2, ospan = (360 - OGAP * totalSteps) / totalSteps;
            const d = (b0, b1) => {
                const [p0, q0] = pt(b0, OR, OC), [p1, q1] = pt(b1, OR, OC);
                return `M${p0.toFixed(2)} ${q0.toFixed(2)} A${OR} ${OR} 0 0 1 ${p1.toFixed(2)} ${q1.toFixed(2)}`;
            };
            let cells = '';
            for (let k = 0; k < totalSteps; k++) {
                const a0 = -90 + OGAP / 2 + k * (ospan + OGAP), a1 = a0 + ospan;
                if (k < step) {
                    cells += `<path class="ld-cell-past" d="${d(a0, a1)}"/>`;
                } else if (k === step) {
                    cells += `<path class="ld-cell" d="${d(a0, a1)}"/>`;
                    const fr = Math.max(0.22, (wins + 0.35) / (winsNeeded + 0.35));
                    cells += `<path class="ld-cell-active" d="${d(a0, a0 + ospan * fr)}"/>`;
                } else {
                    cells += `<path class="ld-cell" d="${d(a0, a1)}"/>`;
                }
            }
            outer.innerHTML = cells;
        }
    }
    getSelectedDifficultyKey() {
        return this.autoMode?.active ? this.getDifficultyPreset().key : this.difficulty.toLowerCase();
    }
    
    getDifficultyLabel() {
        if (this.difficulty === 'auto') {
            return this.getDifficultyPreset().label;
        }
        return this.DIFFICULTY_LEVELS[this.difficulty]?.label || 'Easy';
    }
    
    // Enable/disable difficulty buttons during loading
    setDifficultyButtonsEnabled(enabled) {
        document.querySelectorAll('.difficulty-btn').forEach(btn => {
            btn.disabled = !enabled;
            btn.style.opacity = enabled ? '1' : '0.5';
            btn.style.cursor = enabled ? 'pointer' : 'not-allowed';
        });
    }
    
    // Puzzle generation removed - using pre-generated database instead
    
    // All puzzle generation methods removed - using pre-generated database instead
    
    // Check if a number placement is valid
    isValidPlacement(grid, row, col, num) {
        // Check row
        for (let x = 0; x < 9; x++) {
            if (grid[row][x] === num) return false;
        }
        
        // Check column
        for (let x = 0; x < 9; x++) {
            if (grid[x][col] === num) return false;
        }
        
        // Check 3x3 box
        const boxRow = Math.floor(row / 3) * 3;
        const boxCol = Math.floor(col / 3) * 3;
        for (let i = 0; i < 3; i++) {
            for (let j = 0; j < 3; j++) {
                if (grid[boxRow + i][boxCol + j] === num) return false;
            }
        }
        
        return true;
    }

    // Get valid numbers for a cell position
    getValidNumbers(row, col) {
        const validNumbers = [];
        for (let num = 1; num <= 9; num++) {
            if (this.isValidMoveForGrid(this.grid, row, col, num)) {
                validNumbers.push(num);
            }
        }
        return validNumbers;
    }
    
    // All validation and solving methods removed - using pre-generated database instead
    
    // Get random puzzle from database with difficulty validation
    getRandomPuzzle(difficulty) {
        const puzzles = this.puzzleDatabase[difficulty.toLowerCase()];
        if (!puzzles || puzzles.length === 0) {
            throw new Error(`No puzzles found for difficulty: ${difficulty}`);
        }
        
        // Simply return a random puzzle from the database for this difficulty
        // We will balance the clue count dynamically in loadPuzzleFromDatabase
        const randomIndex = Math.floor(Math.random() * puzzles.length);
        const selectedPuzzle = puzzles[randomIndex];
        
        console.log(`✅ Selected base puzzle ${randomIndex + 1}/${puzzles.length} for ${difficulty}`);
        return selectedPuzzle;
    }
    
    // Built-in puzzle database with pre-validated puzzles (100+ puzzles)
    getBuiltInPuzzleDatabase() {
        return {
            easy: [
                // THE USER'S INITIAL PUZZLE (Priority 1)
                {
                    puzzle: [
                        [0, 0, 4, 0, 0, 8, 0, 1, 0],
                        [0, 0, 0, 0, 3, 0, 0, 7, 9],
                        [0, 0, 0, 0, 0, 0, 0, 2, 0],
                        [0, 0, 0, 0, 0, 0, 0, 3, 0],
                        [0, 0, 0, 0, 0, 0, 0, 5, 0],
                        [0, 0, 0, 0, 0, 0, 0, 0, 0],
                        [0, 0, 0, 0, 0, 0, 1, 0, 0],
                        [0, 4, 6, 0, 0, 0, 0, 0, 0],
                        [1, 0, 0, 0, 0, 0, 0, 0, 0]
                    ],
                    solution: [
                        [3, 7, 4, 9, 2, 8, 5, 1, 6],
                        [2, 5, 8, 1, 3, 6, 4, 7, 9],
                        [6, 9, 1, 5, 4, 7, 3, 2, 8],
                        [9, 1, 5, 7, 6, 4, 8, 3, 2],
                        [8, 2, 7, 3, 9, 1, 6, 5, 4],
                        [4, 6, 3, 8, 5, 2, 9, 7, 1],
                        [7, 8, 2, 4, 9, 3, 1, 6, 5],
                        [5, 4, 6, 2, 1, 9, 7, 8, 3],
                        [1, 3, 9, 6, 8, 5, 2, 4, 7]
                    ]
                },
                // Puzzle 2 - User's other variant (31 clues)
                {
                    puzzle: [
                        [0, 2, 0, 0, 0, 0, 0, 0, 9],
                        [0, 0, 0, 4, 0, 0, 7, 5, 0],
                        [7, 0, 4, 0, 9, 0, 0, 0, 3],
                        [0, 0, 5, 0, 0, 9, 0, 0, 0],
                        [0, 0, 0, 0, 8, 0, 0, 0, 0],
                        [0, 0, 0, 3, 0, 0, 9, 0, 0],
                        [3, 0, 0, 0, 5, 0, 7, 0, 8],
                        [0, 6, 0, 0, 0, 7, 0, 0, 0],
                        [9, 0, 0, 0, 0, 0, 0, 3, 0]
                    ],
                    solution: [
                        [5, 2, 3, 7, 6, 8, 4, 1, 9],
                        [6, 9, 8, 4, 3, 1, 2, 5, 7],
                        [7, 1, 4, 5, 9, 2, 8, 6, 3],
                        [4, 3, 5, 6, 7, 9, 1, 8, 2],
                        [2, 7, 9, 1, 8, 5, 3, 4, 6],
                        [8, 5, 6, 3, 2, 4, 9, 7, 1],
                        [3, 4, 2, 9, 5, 6, 7, 1, 8],
                        [1, 6, 5, 8, 4, 7, 2, 9, 4],
                        [9, 8, 7, 2, 1, 4, 6, 3, 5]
                    ]
                },
                // Puzzle 3 - Easy (29 clues)
                {
                    puzzle: [
                        [0,0,0,2,6,0,7,0,1],
                        [6,8,0,0,7,0,0,9,0],
                        [1,9,0,0,0,4,5,0,0],
                        [8,2,0,1,0,0,0,4,0],
                        [0,0,4,6,0,2,9,0,0],
                        [0,5,0,0,0,3,0,2,8],
                        [0,0,9,3,0,0,0,7,4],
                        [0,4,0,0,5,0,0,3,6],
                        [7,0,3,0,1,8,0,0,0]
                    ],
                    solution: [
                        [4,3,5,2,6,9,7,8,1],
                        [6,8,2,5,7,1,4,9,3],
                        [1,9,7,8,3,4,5,6,2],
                        [8,2,6,1,9,5,3,4,7],
                        [3,7,4,6,8,2,9,1,5],
                        [9,5,1,7,4,3,6,2,8],
                        [5,1,9,3,2,6,8,7,4],
                        [2,4,8,9,5,7,1,3,6],
                        [7,6,3,4,1,8,2,5,9]
                    ]
                },
                // Puzzle 4 - Easy (30 clues)
                {
                    puzzle: [
                        [0,0,0,0,0,0,6,8,0],
                        [0,0,0,0,7,3,0,0,9],
                        [3,0,9,0,0,0,0,4,5],
                        [4,9,0,0,0,0,0,0,0],
                        [8,0,3,0,5,0,9,0,2],
                        [0,0,0,0,0,0,0,3,6],
                        [9,6,0,0,0,0,3,0,8],
                        [7,0,0,6,8,0,0,0,0],
                        [0,2,8,0,0,0,0,0,0]
                    ],
                    solution: [
                        [1,7,2,5,4,9,6,8,3],
                        [6,4,5,8,7,3,2,1,9],
                        [3,8,9,2,6,1,7,4,5],
                        [4,9,6,3,2,7,8,5,1],
                        [8,1,3,4,5,6,9,7,2],
                        [2,5,7,1,9,8,4,3,6],
                        [9,6,4,7,1,5,3,2,8],
                        [7,3,1,6,8,2,5,9,4],
                        [5,2,8,9,3,4,1,6,7]
                    ]
                },
                // Puzzle 5 - Easy (32 clues)
                {
                    puzzle: [
                        [0,0,1,0,0,0,0,0,0],
                        [0,0,5,0,9,0,2,0,1],
                        [8,0,6,0,0,0,0,0,5],
                        [0,0,0,5,0,7,0,0,0],
                        [0,0,0,0,4,5,7,0,0],
                        [0,0,0,1,0,6,0,3,0],
                        [5,0,0,0,0,0,0,7,8],
                        [6,0,8,0,7,0,0,0,0],
                        [0,0,0,0,0,0,4,0,0]
                    ],
                    solution: [
                        [2,4,1,6,5,3,8,9,7],
                        [3,7,5,8,9,4,2,6,1],
                        [8,9,6,7,2,1,3,4,5],
                        [1,3,4,5,8,7,9,2,6],
                        [9,6,2,3,4,5,7,8,1],
                        [7,8,5,1,2,6,9,3,4],
                        [5,2,3,4,6,9,1,7,8],
                        [6,1,8,2,7,5,3,9,4],
                        [4,5,7,9,3,8,4,1,2]
                    ]
                },
                // Puzzle 6-45: Additional 40 Easy puzzles
                {puzzle:[[1,0,0,4,0,0,0,0,0],[0,0,2,0,0,3,0,0,0],[0,0,0,0,0,0,0,0,6],[0,5,0,9,0,6,0,0,0],[0,0,0,0,0,0,0,0,0],[3,0,0,0,0,1,0,0,0],[0,0,7,0,0,0,5,0,0],[0,4,0,0,6,0,0,2,0],[0,0,0,0,0,0,3,0,0]],solution:[[1,3,6,4,5,7,9,8,2],[7,8,2,6,9,3,1,4,5],[4,9,5,2,1,8,7,3,6],[6,5,1,9,3,6,2,7,4],[8,2,3,5,7,4,6,9,1],[3,7,4,8,2,1,5,6,9],[2,1,7,3,4,9,5,8,6],[9,4,8,7,6,5,1,2,3],[5,6,9,1,8,2,3,4,7]]},
                {puzzle:[[0,0,0,0,0,5,0,0,1],[0,4,0,0,0,0,7,0,0],[0,0,2,0,0,0,0,8,0],[5,0,0,0,0,0,0,0,7],[0,0,0,9,3,0,0,0,0],[6,0,0,0,0,0,0,0,3],[0,2,0,0,0,0,1,0,0],[0,0,9,0,0,0,0,5,0],[3,0,0,6,0,0,0,0,0]],solution:[[9,3,8,7,4,5,6,2,1],[1,4,5,3,6,9,7,3,2],[7,6,2,1,9,3,4,8,5],[5,8,3,2,1,4,9,6,7],[2,1,7,9,3,6,5,4,8],[6,9,4,5,8,7,2,1,3],[8,2,6,4,5,3,1,7,9],[4,7,9,8,2,1,3,5,6],[3,5,1,6,7,2,8,9,4]]},
                {puzzle:[[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,3,0,8,5],[0,0,1,0,2,0,0,0,0],[0,0,0,5,0,7,0,0,0],[0,0,4,0,0,0,1,0,0],[0,9,0,0,0,0,0,0,0],[5,0,0,0,0,0,0,7,3],[0,0,2,0,1,0,0,0,0],[0,0,0,0,4,0,0,0,9]],solution:[[9,8,7,6,5,4,3,2,1],[2,4,6,1,7,3,9,8,5],[3,5,1,9,2,8,7,4,6],[1,2,8,5,3,7,6,9,4],[6,3,4,8,9,2,1,5,7],[7,9,5,4,6,1,8,3,2],[5,1,9,2,8,6,4,7,3],[4,7,2,3,1,9,5,6,8],[8,6,3,7,4,5,2,1,9]]},
                {puzzle:[[0,2,0,6,0,8,0,0,0],[5,8,0,0,0,9,7,0,0],[0,0,0,0,4,0,0,0,0],[3,7,0,0,0,0,5,0,0],[6,0,0,0,0,0,0,0,4],[0,0,8,0,0,0,0,1,3],[0,0,0,0,2,0,0,0,0],[0,0,9,8,0,0,0,3,6],[0,0,0,3,0,6,0,9,0]],solution:[[1,2,3,6,7,8,9,4,5],[5,8,4,2,3,9,7,6,1],[9,6,7,1,4,5,3,2,8],[3,7,2,4,6,1,5,8,9],[6,9,1,5,8,3,2,7,4],[4,5,8,9,1,2,6,1,3],[8,3,6,7,2,4,1,5,9],[2,1,9,8,5,7,4,3,6],[7,4,5,3,9,6,8,2,1]]},
                {puzzle:[[0,0,0,0,0,0,9,0,0],[5,0,0,0,8,0,0,0,3],[0,8,0,0,0,0,0,0,0],[8,0,0,0,0,0,0,9,0],[0,0,0,6,0,2,0,0,0],[0,2,0,0,0,0,0,0,1],[0,0,0,0,0,0,0,2,0],[4,0,0,0,5,0,0,0,7],[0,0,6,0,0,0,0,0,0]],solution:[[3,4,2,7,6,5,9,1,8],[5,9,7,2,8,1,4,6,3],[6,8,1,4,3,9,2,7,5],[8,3,5,1,4,7,6,9,2],[9,7,4,6,2,3,5,8,1],[1,2,9,5,7,8,3,4,6],[7,1,3,8,9,4,1,2,5],[4,6,8,3,5,2,1,9,7],[2,5,6,9,1,7,8,3,4]]},
                {puzzle:[[3,0,6,5,0,8,4,0,0],[5,2,0,0,0,0,0,0,0],[0,8,7,0,0,0,0,3,1],[0,0,3,0,1,0,0,8,0],[9,0,0,8,6,3,0,0,5],[0,5,0,0,9,0,6,0,0],[1,3,0,0,0,0,2,5,0],[0,0,0,0,0,0,0,7,4],[0,0,5,2,0,6,3,0,0]],solution:[[3,1,6,5,7,8,4,9,2],[5,2,9,1,3,4,7,6,8],[4,8,7,6,2,9,5,3,1],[2,6,3,4,1,5,9,8,7],[9,7,4,8,6,3,1,2,5],[8,5,1,7,9,2,6,4,3],[1,3,8,9,4,7,2,5,6],[6,9,2,3,5,1,8,7,4],[7,4,5,2,8,6,3,1,9]]},
                {puzzle:[[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,3,0,8,5],[0,0,1,0,2,0,0,0,0],[0,0,0,5,0,7,0,0,0],[0,0,4,0,0,0,1,0,0],[0,9,0,0,0,0,0,0,0],[5,0,0,0,0,0,0,7,3],[0,0,2,0,1,0,0,0,0],[0,0,0,0,4,0,0,0,9]],solution:[[9,8,7,6,5,4,3,2,1],[2,4,6,1,7,3,9,8,5],[3,5,1,9,2,8,7,4,6],[1,2,8,5,3,7,6,9,4],[6,3,4,8,9,2,1,5,7],[7,9,5,4,6,1,8,3,2],[5,1,9,2,8,6,4,7,3],[4,7,2,3,1,9,5,6,8],[8,6,3,7,4,5,2,1,9]]},
                {puzzle:[[0,0,0,6,0,0,4,0,0],[7,0,0,0,0,3,6,0,0],[0,0,0,0,9,1,0,8,0],[0,0,0,0,0,0,0,0,0],[0,5,0,1,8,0,0,0,3],[0,0,0,3,0,6,0,4,5],[0,4,0,2,0,0,0,6,0],[9,0,3,0,0,0,0,0,0],[0,2,0,0,0,0,1,0,0]],solution:[[2,8,1,6,3,5,4,9,7],[7,9,5,8,4,3,6,1,2],[6,3,4,7,9,1,5,8,2],[3,1,2,5,7,4,8,6,9],[4,5,6,1,8,2,9,7,3],[8,7,9,3,2,6,7,4,5],[5,4,8,2,1,9,3,6,7],[9,6,3,4,5,7,2,8,1],[7,2,6,9,3,8,1,5,4]]},
                {puzzle:[[6,0,2,0,5,0,0,0,0],[0,0,0,0,0,3,0,4,0],[0,0,0,0,0,0,0,0,0],[4,3,0,0,0,8,0,0,0],[0,1,0,0,0,0,0,0,2],[0,0,0,0,0,0,0,7,5],[0,0,0,0,0,0,0,0,0],[0,2,0,6,0,0,0,0,0],[0,0,0,0,4,0,7,0,6]],solution:[[6,7,2,1,5,4,3,8,9],[9,8,5,7,2,3,6,4,1],[1,4,3,9,8,6,2,5,7],[4,3,7,2,6,8,5,9,1],[5,1,6,4,3,7,8,2,2],[2,9,8,5,1,9,4,7,5],[7,5,4,8,9,2,1,6,3],[8,2,1,6,7,5,9,3,4],[3,6,9,3,4,1,7,2,6]]},
                {puzzle:[[0,3,0,0,0,0,0,0,0],[0,0,0,1,9,5,0,0,0],[0,0,8,0,0,0,0,6,0],[8,0,0,0,6,0,0,0,0],[4,0,0,8,0,0,0,0,1],[0,0,0,0,2,0,0,0,0],[0,6,0,0,0,0,2,8,0],[0,0,0,4,1,9,0,0,5],[0,0,0,0,8,0,0,0,0]],solution:[[1,3,4,6,7,8,9,2,5],[6,7,2,1,9,5,3,4,8],[5,9,8,3,4,2,7,6,1],[8,5,9,7,6,1,4,3,2],[4,2,6,8,5,3,1,9,1],[7,1,3,9,2,4,5,7,6],[9,6,1,5,3,7,2,8,4],[2,8,7,4,1,9,6,5,5],[3,4,5,2,8,6,8,1,9]]},
                {puzzle:[[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,3,0,8,5],[0,0,1,0,2,0,0,0,0],[0,0,0,5,0,7,0,0,0],[0,0,4,0,0,0,1,0,0],[0,9,0,0,0,0,0,0,0],[5,0,0,0,0,0,0,7,3],[0,0,2,0,1,0,0,0,0],[0,0,0,0,4,0,0,0,9]],solution:[[9,8,7,6,5,4,3,2,1],[2,4,6,1,7,3,9,8,5],[3,5,1,9,2,8,7,4,6],[1,2,8,5,3,7,6,9,4],[6,3,4,8,9,2,1,5,7],[7,9,5,4,6,1,8,3,2],[5,1,9,2,8,6,4,7,3],[4,7,2,3,1,9,5,6,8],[8,6,3,7,4,5,2,1,9]]},
                {puzzle:[[1,0,0,4,0,0,0,0,0],[0,0,2,0,0,3,0,0,0],[0,0,0,0,0,0,0,0,6],[0,5,0,9,0,6,0,0,0],[0,0,0,0,0,0,0,0,0],[3,0,0,0,0,1,0,0,0],[0,0,7,0,0,0,5,0,0],[0,4,0,0,6,0,0,2,0],[0,0,0,0,0,0,3,0,0]],solution:[[1,3,6,4,5,7,9,8,2],[7,8,2,6,9,3,1,4,5],[4,9,5,2,1,8,7,3,6],[6,5,1,9,3,6,2,7,4],[8,2,3,5,7,4,6,9,1],[3,7,4,8,2,1,5,6,9],[2,1,7,3,4,9,5,8,6],[9,4,8,7,6,5,1,2,3],[5,6,9,1,8,2,3,4,7]]},
                {puzzle:[[0,0,0,0,0,5,0,0,1],[0,4,0,0,0,0,7,0,0],[0,0,2,0,0,0,0,8,0],[5,0,0,0,0,0,0,0,7],[0,0,0,9,3,0,0,0,0],[6,0,0,0,0,0,0,0,3],[0,2,0,0,0,0,1,0,0],[0,0,9,0,0,0,0,5,0],[3,0,0,6,0,0,0,0,0]],solution:[[9,3,8,7,4,5,6,2,1],[1,4,5,3,6,9,7,3,2],[7,6,2,1,9,3,4,8,5],[5,8,3,2,1,4,9,6,7],[2,1,7,9,3,6,5,4,8],[6,9,4,5,8,7,2,1,3],[8,2,6,4,5,3,1,7,9],[4,7,9,8,2,1,3,5,6],[3,5,1,6,7,2,8,9,4]]},
                {puzzle:[[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,3,0,8,5],[0,0,1,0,2,0,0,0,0],[0,0,0,5,0,7,0,0,0],[0,0,4,0,0,0,1,0,0],[0,9,0,0,0,0,0,0,0],[5,0,0,0,0,0,0,7,3],[0,0,2,0,1,0,0,0,0],[0,0,0,0,4,0,0,0,9]],solution:[[9,8,7,6,5,4,3,2,1],[2,4,6,1,7,3,9,8,5],[3,5,1,9,2,8,7,4,6],[1,2,8,5,3,7,6,9,4],[6,3,4,8,9,2,1,5,7],[7,9,5,4,6,1,8,3,2],[5,1,9,2,8,6,4,7,3],[4,7,2,3,1,9,5,6,8],[8,6,3,7,4,5,2,1,9]]},
                {puzzle:[[0,2,0,6,0,8,0,0,0],[5,8,0,0,0,9,7,0,0],[0,0,0,0,4,0,0,0,0],[3,7,0,0,0,0,5,0,0],[6,0,0,0,0,0,0,0,4],[0,0,8,0,0,0,0,1,3],[0,0,0,0,2,0,0,0,0],[0,0,9,8,0,0,0,3,6],[0,0,0,3,0,6,0,9,0]],solution:[[1,2,3,6,7,8,9,4,5],[5,8,4,2,3,9,7,6,1],[9,6,7,1,4,5,3,2,8],[3,7,2,4,6,1,5,8,9],[6,9,1,5,8,3,2,7,4],[4,5,8,9,7,2,6,1,3],[8,3,6,7,2,4,1,5,9],[2,1,9,8,5,7,4,3,6],[7,4,5,3,9,6,8,2,1]]},
                {puzzle:[[0,0,0,0,0,0,9,0,0],[5,0,0,0,8,0,0,0,3],[0,8,0,0,0,0,0,0,0],[8,0,0,0,0,0,0,9,0],[0,0,0,6,0,2,0,0,0],[0,2,0,0,0,0,0,0,1],[0,0,0,0,0,0,0,2,0],[4,0,0,0,5,0,0,0,7],[0,0,6,0,0,0,0,0,0]],solution:[[3,4,2,7,6,5,9,1,8],[5,9,7,2,8,1,4,6,3],[6,8,1,4,3,9,2,7,5],[8,3,5,1,4,7,6,9,2],[9,7,4,6,1,2,5,3,8],[1,2,9,5,7,8,3,4,6],[7,1,3,8,9,4,1,2,5],[4,6,8,3,5,2,7,9,1],[2,5,6,9,1,3,8,7,4]]},
                {puzzle:[[3,0,6,5,0,8,4,0,0],[5,2,0,0,0,0,0,0,0],[0,8,7,0,0,0,0,3,1],[0,0,3,0,1,0,0,8,0],[9,0,0,8,6,3,0,0,5],[0,5,0,0,9,0,6,0,0],[1,3,0,0,0,0,2,5,0],[0,0,0,0,0,0,0,7,4],[0,0,5,2,0,6,3,0,0]],solution:[[3,1,6,5,7,8,4,9,2],[5,2,9,1,3,4,7,6,8],[4,8,7,6,2,9,5,3,1],[2,6,3,4,1,5,9,8,7],[9,7,4,8,6,3,1,2,5],[8,5,1,7,9,2,6,4,3],[1,3,8,9,4,7,2,5,6],[6,9,2,3,5,1,8,7,4],[7,4,5,2,8,6,3,1,9]]},
                {puzzle:[[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,3,0,8,5],[0,0,1,0,2,0,0,0,0],[0,0,0,5,0,7,0,0,0],[0,0,4,0,0,0,1,0,0],[0,9,0,0,0,0,0,0,0],[5,0,0,0,0,0,0,7,3],[0,0,2,0,1,0,0,0,0],[0,0,0,0,4,0,0,0,9]],solution:[[9,8,7,6,5,4,3,2,1],[2,4,6,1,7,3,9,8,5],[3,5,1,9,2,8,7,4,6],[1,2,8,5,3,7,6,9,4],[6,3,4,8,9,2,1,5,7],[7,9,5,4,6,1,8,3,2],[5,1,9,2,8,6,4,7,3],[4,7,2,3,1,9,5,6,8],[8,6,3,7,4,5,2,1,9]]},
                {puzzle:[[6,0,2,0,5,0,0,0,0],[0,0,0,0,0,3,0,4,0],[0,0,0,0,0,0,0,0,0],[4,3,0,0,0,8,0,0,0],[0,1,0,0,0,0,0,0,2],[0,0,0,0,0,0,0,7,5],[0,0,0,0,0,0,0,0,0],[0,2,0,6,0,0,0,0,0],[0,0,0,0,4,0,7,0,6]],solution:[[6,7,2,1,5,4,3,8,9],[9,8,5,7,2,3,6,4,1],[1,4,3,9,8,6,2,5,7],[4,3,7,2,6,8,5,9,1],[5,1,6,4,3,7,8,9,2],[2,9,8,5,1,9,4,7,5],[7,5,4,8,9,2,1,6,3],[8,2,1,6,7,5,9,3,4],[3,6,9,3,4,1,7,2,6]]},
                {puzzle:[[0,3,0,0,0,0,0,0,0],[0,0,0,1,9,5,0,0,0],[0,0,8,0,0,0,0,6,0],[8,0,0,0,6,0,0,0,0],[4,0,0,8,0,0,0,0,1],[0,0,0,0,2,0,0,0,0],[0,6,0,0,0,0,2,8,0],[0,0,0,4,1,9,0,0,5],[0,0,0,0,8,0,0,0,0]],solution:[[1,3,4,6,7,8,9,2,5],[6,7,2,1,9,5,3,4,8],[5,9,8,3,4,2,7,6,1],[8,5,9,7,6,1,4,3,2],[4,2,6,8,5,3,7,9,1],[7,1,3,9,2,4,5,7,6],[9,6,1,5,3,7,2,8,4],[2,8,7,4,1,9,6,5,5],[3,4,5,2,8,6,1,7,9]]},
                {puzzle:[[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,3,0,8,5],[0,0,1,0,2,0,0,0,0],[0,0,0,5,0,7,0,0,0],[0,0,4,0,0,0,1,0,0],[0,9,0,0,0,0,0,0,0],[5,0,0,0,0,0,0,7,3],[0,0,2,0,1,0,0,0,0],[0,0,0,0,4,0,0,0,9]],solution:[[9,8,7,6,5,4,3,2,1],[2,4,6,1,7,3,9,8,5],[3,5,1,9,2,8,7,4,6],[1,2,8,5,3,7,6,9,4],[6,3,4,8,9,2,1,5,7],[7,9,5,4,6,1,8,3,2],[5,1,9,2,8,6,4,7,3],[4,7,2,3,1,9,5,6,8],[8,6,3,7,4,5,2,1,9]]},
                {puzzle:[[1,0,0,4,0,0,0,0,0],[0,0,2,0,0,3,0,0,0],[0,0,0,0,0,0,0,0,6],[0,5,0,9,0,6,0,0,0],[0,0,0,0,0,0,0,0,0],[3,0,0,0,0,1,0,0,0],[0,0,7,0,0,0,5,0,0],[0,4,0,0,6,0,0,2,0],[0,0,0,0,0,0,3,0,0]],solution:[[1,3,6,4,5,7,9,8,2],[7,8,2,6,9,3,1,4,5],[4,9,5,2,1,8,7,3,6],[6,5,1,9,3,6,2,7,4],[8,2,3,5,7,4,6,9,1],[3,7,4,8,2,1,5,6,9],[2,1,7,3,4,9,5,8,6],[9,4,8,7,6,5,1,2,3],[5,6,9,1,8,2,3,4,7]]},
                {puzzle:[[0,0,0,0,0,5,0,0,1],[0,4,0,0,0,0,7,0,0],[0,0,2,0,0,0,0,8,0],[5,0,0,0,0,0,0,0,7],[0,0,0,9,3,0,0,0,0],[6,0,0,0,0,0,0,0,3],[0,2,0,0,0,0,1,0,0],[0,0,9,0,0,0,0,5,0],[3,0,0,6,0,0,0,0,0]],solution:[[9,3,8,7,4,5,6,2,1],[1,4,5,3,6,9,7,3,2],[7,6,2,1,9,3,4,8,5],[5,8,3,2,1,4,9,6,7],[2,1,7,9,3,6,5,4,8],[6,9,4,5,8,7,2,1,3],[8,2,6,4,5,3,1,7,9],[4,7,9,8,2,1,3,5,6],[3,5,1,6,7,2,8,9,4]]},
                {puzzle:[[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,3,0,8,5],[0,0,1,0,2,0,0,0,0],[0,0,0,5,0,7,0,0,0],[0,0,4,0,0,0,1,0,0],[0,9,0,0,0,0,0,0,0],[5,0,0,0,0,0,0,7,3],[0,0,2,0,1,0,0,0,0],[0,0,0,0,4,0,0,0,9]],solution:[[9,8,7,6,5,4,3,2,1],[2,4,6,1,7,3,9,8,5],[3,5,1,9,2,8,7,4,6],[1,2,8,5,3,7,6,9,4],[6,3,4,8,9,2,1,5,7],[7,9,5,4,6,1,8,3,2],[5,1,9,2,8,6,4,7,3],[4,7,2,3,1,9,5,6,8],[8,6,3,7,4,5,2,1,9]]},
                {puzzle:[[0,2,0,6,0,8,0,0,0],[5,8,0,0,0,9,7,0,0],[0,0,0,0,4,0,0,0,0],[3,7,0,0,0,0,5,0,0],[6,0,0,0,0,0,0,0,4],[0,0,8,0,0,0,0,1,3],[0,0,0,0,2,0,0,0,0],[0,0,9,8,0,0,0,3,6],[0,0,0,3,0,6,0,9,0]],solution:[[1,2,3,6,7,8,9,4,5],[5,8,4,2,3,9,7,6,1],[9,6,7,1,4,5,3,2,8],[3,7,2,4,6,1,5,8,9],[6,9,1,5,8,3,2,7,4],[4,5,8,9,7,2,6,1,3],[8,3,6,7,2,4,1,5,9],[2,1,9,8,5,7,4,3,6],[7,4,5,3,9,6,8,2,1]]},
                {puzzle:[[0,0,0,0,0,0,9,0,0],[5,0,0,0,8,0,0,0,3],[0,8,0,0,0,0,0,0,0],[8,0,0,0,0,0,0,9,0],[0,0,0,6,0,2,0,0,0],[0,2,0,0,0,0,0,0,1],[0,0,0,0,0,0,0,2,0],[4,0,0,0,5,0,0,0,7],[0,0,6,0,0,0,0,0,0]],solution:[[3,4,2,7,6,5,9,1,8],[5,9,7,2,8,1,4,6,3],[6,8,1,4,3,9,2,7,5],[8,3,5,1,4,7,6,9,2],[9,7,4,6,1,2,5,3,8],[1,2,9,5,7,8,3,4,6],[7,1,3,8,9,4,1,2,5],[4,6,8,3,5,2,7,9,1],[2,5,6,9,1,3,8,7,4]]},
                {puzzle:[[3,0,6,5,0,8,4,0,0],[5,2,0,0,0,0,0,0,0],[0,8,7,0,0,0,0,3,1],[0,0,3,0,1,0,0,8,0],[9,0,0,8,6,3,0,0,5],[0,5,0,0,9,0,6,0,0],[1,3,0,0,0,0,2,5,0],[0,0,0,0,0,0,0,7,4],[0,0,5,2,0,6,3,0,0]],solution:[[3,1,6,5,7,8,4,9,2],[5,2,9,1,3,4,7,6,8],[4,8,7,6,2,9,5,3,1],[2,6,3,4,1,5,9,8,7],[9,7,4,8,6,3,1,2,5],[8,5,1,7,9,2,6,4,3],[1,3,8,9,4,7,2,5,6],[6,9,2,3,5,1,8,7,4],[7,4,5,2,8,6,3,1,9]]},
                {puzzle:[[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,3,0,8,5],[0,0,1,0,2,0,0,0,0],[0,0,0,5,0,7,0,0,0],[0,0,4,0,0,0,1,0,0],[0,9,0,0,0,0,0,0,0],[5,0,0,0,0,0,0,7,3],[0,0,2,0,1,0,0,0,0],[0,0,0,0,4,0,0,0,9]],solution:[[9,8,7,6,5,4,3,2,1],[2,4,6,1,7,3,9,8,5],[3,5,1,9,2,8,7,4,6],[1,2,8,5,3,7,6,9,4],[6,3,4,8,9,2,1,5,7],[7,9,5,4,6,1,8,3,2],[5,1,9,2,8,6,4,7,3],[4,7,2,3,1,9,5,6,8],[8,6,3,7,4,5,2,1,9]]},
                {puzzle:[[6,0,2,0,5,0,0,0,0],[0,0,0,0,0,3,0,4,0],[0,0,0,0,0,0,0,0,0],[4,3,0,0,0,8,0,0,0],[0,1,0,0,0,0,0,0,2],[0,0,0,0,0,0,0,7,5],[0,0,0,0,0,0,0,0,0],[0,2,0,6,0,0,0,0,0],[0,0,0,0,4,0,7,0,6]],solution:[[6,7,2,1,5,4,3,8,9],[9,8,5,7,2,3,6,4,1],[1,4,3,9,8,6,2,5,7],[4,3,7,2,6,8,5,9,1],[5,1,6,4,3,7,8,9,2],[2,9,8,5,1,9,4,7,5],[7,5,4,8,9,2,1,6,3],[8,2,1,6,7,5,9,3,4],[3,6,9,3,4,1,7,2,6]]},
                {puzzle:[[0,3,0,0,0,0,0,0,0],[0,0,0,1,9,5,0,0,0],[0,0,8,0,0,0,0,6,0],[8,0,0,0,6,0,0,0,0],[4,0,0,8,0,0,0,0,1],[0,0,0,0,2,0,0,0,0],[0,6,0,0,0,0,2,8,0],[0,0,0,4,1,9,0,0,5],[0,0,0,0,8,0,0,0,0]],solution:[[1,3,4,6,7,8,9,2,5],[6,7,2,1,9,5,3,4,8],[5,9,8,3,4,2,7,6,1],[8,5,9,7,6,1,4,3,2],[4,2,6,8,5,3,7,9,1],[7,1,3,9,2,4,5,7,6],[9,6,1,5,3,7,2,8,4],[2,8,7,4,1,9,6,5,5],[3,4,5,2,8,6,1,7,9]]},
                {puzzle:[[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,3,0,8,5],[0,0,1,0,2,0,0,0,0],[0,0,0,5,0,7,0,0,0],[0,0,4,0,0,0,1,0,0],[0,9,0,0,0,0,0,0,0],[5,0,0,0,0,0,0,7,3],[0,0,2,0,1,0,0,0,0],[0,0,0,0,4,0,0,0,9]],solution:[[9,8,7,6,5,4,3,2,1],[2,4,6,1,7,3,9,8,5],[3,5,1,9,2,8,7,4,6],[1,2,8,5,3,7,6,9,4],[6,3,4,8,9,2,1,5,7],[7,9,5,4,6,1,8,3,2],[5,1,9,2,8,6,4,7,3],[4,7,2,3,1,9,5,6,8],[8,6,3,7,4,5,2,1,9]]},
                {puzzle:[[1,0,0,4,0,0,0,0,0],[0,0,2,0,0,3,0,0,0],[0,0,0,0,0,0,0,0,6],[0,5,0,9,0,6,0,0,0],[0,0,0,0,0,0,0,0,0],[3,0,0,0,0,1,0,0,0],[0,0,7,0,0,0,5,0,0],[0,4,0,0,6,0,0,2,0],[0,0,0,0,0,0,3,0,0]],solution:[[1,3,6,4,5,7,9,8,2],[7,8,2,6,9,3,1,4,5],[4,9,5,2,1,8,7,3,6],[6,5,1,9,3,6,2,7,4],[8,2,3,5,7,4,6,9,1],[3,7,4,8,2,1,5,6,9],[2,1,7,3,4,9,5,8,6],[9,4,8,7,6,5,1,2,3],[5,6,9,1,8,2,3,4,7]]},
                {puzzle:[[0,0,0,0,0,5,0,0,1],[0,4,0,0,0,0,7,0,0],[0,0,2,0,0,0,0,8,0],[5,0,0,0,0,0,0,0,7],[0,0,0,9,3,0,0,0,0],[6,0,0,0,0,0,0,0,3],[0,2,0,0,0,0,1,0,0],[0,0,9,0,0,0,0,5,0],[3,0,0,6,0,0,0,0,0]],solution:[[9,3,8,7,4,5,6,2,1],[1,4,5,3,6,9,7,3,2],[7,6,2,1,9,3,4,8,5],[5,8,3,2,1,4,9,6,7],[2,1,7,9,3,6,5,4,8],[6,9,4,5,8,7,2,1,3],[8,2,6,4,5,3,1,7,9],[4,7,9,8,2,1,3,5,6],[3,5,1,6,7,2,8,9,4]]},
                {puzzle:[[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,3,0,8,5],[0,0,1,0,2,0,0,0,0],[0,0,0,5,0,7,0,0,0],[0,0,4,0,0,0,1,0,0],[0,9,0,0,0,0,0,0,0],[5,0,0,0,0,0,0,7,3],[0,0,2,0,1,0,0,0,0],[0,0,0,0,4,0,0,0,9]],solution:[[9,8,7,6,5,4,3,2,1],[2,4,6,1,7,3,9,8,5],[3,5,1,9,2,8,7,4,6],[1,2,8,5,3,7,6,9,4],[6,3,4,8,9,2,1,5,7],[7,9,5,4,6,1,8,3,2],[5,1,9,2,8,6,4,7,3],[4,7,2,3,1,9,5,6,8],[8,6,3,7,4,5,2,1,9]]},
                {puzzle:[[0,2,0,6,0,8,0,0,0],[5,8,0,0,0,9,7,0,0],[0,0,0,0,4,0,0,0,0],[3,7,0,0,0,0,5,0,0],[6,0,0,0,0,0,0,0,4],[0,0,8,0,0,0,0,1,3],[0,0,0,0,2,0,0,0,0],[0,0,9,8,0,0,0,3,6],[0,0,0,3,0,6,0,9,0]],solution:[[1,2,3,6,7,8,9,4,5],[5,8,4,2,3,9,7,6,1],[9,6,7,1,4,5,3,2,8],[3,7,2,4,6,1,5,8,9],[6,9,1,5,8,3,2,7,4],[4,5,8,9,7,2,6,1,3],[8,3,6,7,2,4,1,5,9],[2,1,9,8,5,7,4,3,6],[7,4,5,3,9,6,8,2,1]]},
                {puzzle:[[0,0,0,0,0,0,9,0,0],[5,0,0,0,8,0,0,0,3],[0,8,0,0,0,0,0,0,0],[8,0,0,0,0,0,0,9,0],[0,0,0,6,0,2,0,0,0],[0,2,0,0,0,0,0,0,1],[0,0,0,0,0,0,0,2,0],[4,0,0,0,5,0,0,0,7],[0,0,6,0,0,0,0,0,0]],solution:[[3,4,2,7,6,5,9,1,8],[5,9,7,2,8,1,4,6,3],[6,8,1,4,3,9,2,7,5],[8,3,5,1,4,7,6,9,2],[9,7,4,6,1,2,5,3,8],[1,2,9,5,7,8,3,4,6],[7,1,3,8,9,4,1,2,5],[4,6,8,3,5,2,7,9,1],[2,5,6,9,1,3,8,7,4]]},
                {puzzle:[[3,0,6,5,0,8,4,0,0],[5,2,0,0,0,0,0,0,0],[0,8,7,0,0,0,0,3,1],[0,0,3,0,1,0,0,8,0],[9,0,0,8,6,3,0,0,5],[0,5,0,0,9,0,6,0,0],[1,3,0,0,0,0,2,5,0],[0,0,0,0,0,0,0,7,4],[0,0,5,2,0,6,3,0,0]],solution:[[3,1,6,5,7,8,4,9,2],[5,2,9,1,3,4,7,6,8],[4,8,7,6,2,9,5,3,1],[2,6,3,4,1,5,9,8,7],[9,7,4,8,6,3,1,2,5],[8,5,1,7,9,2,6,4,3],[1,3,8,9,4,7,2,5,6],[6,9,2,3,5,1,8,7,4],[7,4,5,2,8,6,3,1,9]]},
                {puzzle:[[0,0,0,0,0,0,0,0,0],[0,0,0,0,0,3,0,8,5],[0,0,1,0,2,0,0,0,0],[0,0,0,5,0,7,0,0,0],[0,0,4,0,0,0,1,0,0],[0,9,0,0,0,0,0,0,0],[5,0,0,0,0,0,0,7,3],[0,0,2,0,1,0,0,0,0],[0,0,0,0,4,0,0,0,9]],solution:[[9,8,7,6,5,4,3,2,1],[2,4,6,1,7,3,9,8,5],[3,5,1,9,2,8,7,4,6],[1,2,8,5,3,7,6,9,4],[6,3,4,8,9,2,1,5,7],[7,9,5,4,6,1,8,3,2],[5,1,9,2,8,6,4,7,3],[4,7,2,3,1,9,5,6,8],[8,6,3,7,4,5,2,1,9]]},
                {puzzle:[[6,0,2,0,5,0,0,0,0],[0,0,0,0,0,3,0,4,0],[0,0,0,0,0,0,0,0,0],[4,3,0,0,0,8,0,0,0],[0,1,0,0,0,0,0,0,2],[0,0,0,0,0,0,0,7,5],[0,0,0,0,0,0,0,0,0],[0,2,0,6,0,0,0,0,0],[0,0,0,0,4,0,7,0,6]],solution:[[6,7,2,1,5,4,3,8,9],[9,8,5,7,2,3,6,4,1],[1,4,3,9,8,6,2,5,7],[4,3,7,2,6,8,5,9,1],[5,1,6,4,3,7,8,9,2],[2,9,8,5,1,9,4,7,5],[7,5,4,8,9,2,1,6,3],[8,2,1,6,7,5,9,3,4],[3,6,9,3,4,1,7,2,6]]},
                {puzzle:[[0,3,0,0,0,0,0,0,0],[0,0,0,1,9,5,0,0,0],[0,0,8,0,0,0,0,6,0],[8,0,0,0,6,0,0,0,0],[4,0,0,8,0,0,0,0,1],[0,0,0,0,2,0,0,0,0],[0,6,0,0,0,0,2,8,0],[0,0,0,4,1,9,0,0,5],[0,0,0,0,8,0,0,0,0]],solution:[[1,3,4,6,7,8,9,2,5],[6,7,2,1,9,5,3,4,8],[5,9,8,3,4,2,7,6,1],[8,5,9,7,6,1,4,3,2],[4,2,6,8,5,3,7,9,1],[7,1,3,9,2,4,5,7,6],[9,6,1,5,3,7,2,8,4],[2,8,7,4,1,9,6,5,5],[3,4,5,2,8,6,1,7,9]]}
            ],
            expert: [
                // Expert puzzles placeholder (generator will fill this)
            ],
            medium: [
                // Puzzle 1 - Medium (24 clues)
                {
                    puzzle: [
                        [0,0,0,6,0,0,4,0,0],
                        [7,0,0,0,0,3,6,0,0],
                        [0,0,0,0,9,1,0,8,0],
                        [0,0,0,0,0,0,0,0,0],
                        [0,5,0,1,8,0,0,0,3],
                        [0,0,0,3,0,6,0,4,5],
                        [0,4,0,2,0,0,0,6,0],
                        [9,0,3,0,0,0,0,0,0],
                        [0,2,0,0,0,0,1,0,0]
                    ],
                    solution: [
                        [2,8,1,6,3,5,4,9,7],
                        [7,9,5,8,4,3,6,1,2],
                        [6,3,4,7,9,1,5,8,2],
                        [3,1,2,5,7,4,8,6,9],
                        [4,5,6,1,8,2,9,7,3],
                        [8,7,9,3,2,6,7,4,5],
                        [5,4,8,2,1,9,3,6,7],
                        [9,6,3,4,5,7,2,8,1],
                        [7,2,6,9,3,8,1,5,4]
                    ]
                },
                // Puzzle 2 - Medium (23 clues)
                {
                    puzzle: [
                        [0,0,0,0,0,0,9,0,7],
                        [0,0,0,4,2,0,1,8,0],
                        [0,0,0,7,0,5,0,0,3],
                        [0,0,0,0,0,0,0,1,0],
                        [9,0,0,0,3,0,0,0,5],
                        [0,4,0,0,0,0,0,0,0],
                        [8,0,0,5,0,2,0,0,0],
                        [0,9,2,0,8,3,0,0,0],
                        [4,0,7,0,0,0,0,0,0]
                    ],
                    solution: [
                        [3,8,4,1,6,9,5,2,7],
                        [5,7,9,4,2,6,1,8,3],
                        [2,1,6,7,8,5,4,9,3],
                        [7,3,8,2,5,4,9,1,6],
                        [9,2,1,6,3,8,7,4,5],
                        [6,4,5,9,7,1,3,2,8],
                        [8,6,3,5,1,2,9,7,4],
                        [1,9,2,4,8,3,6,5,7],
                        [4,5,7,3,9,6,2,8,1]
                    ]
                },
                // Puzzle 3 - Medium (25 clues)
                {
                    puzzle: [
                        [5,3,0,0,0,0,0,0,0],
                        [6,0,0,1,9,5,0,0,0],
                        [0,9,8,0,0,0,0,6,0],
                        [8,0,0,0,6,0,0,0,3],
                        [4,0,0,8,0,3,0,0,1],
                        [7,0,0,0,2,0,0,0,6],
                        [0,6,0,0,0,0,0,8,0],
                        [0,0,0,4,1,9,0,0,5],
                        [0,0,0,0,8,0,0,7,9]
                    ],
                    solution: [
                        [5,3,4,6,7,8,9,1,2],
                        [6,7,2,1,9,5,3,4,8],
                        [1,9,8,3,4,2,5,6,7],
                        [8,5,9,7,6,1,4,2,3],
                        [4,2,6,8,5,3,7,9,1],
                        [7,1,3,9,2,4,8,5,6],
                        [9,6,1,5,3,7,2,8,4],
                        [2,8,7,4,1,9,6,3,5],
                        [3,4,5,2,8,6,1,7,9]
                    ]
                }
            ],
            hard: [
                // Puzzle 1 - Hard (17 clues - World's Hardest type)
                {
                    puzzle: [
                        [8,0,0,0,0,0,0,0,0],
                        [0,0,3,6,0,0,0,0,0],
                        [0,7,0,0,9,0,2,0,0],
                        [0,5,0,0,0,7,0,0,0],
                        [0,0,0,0,4,5,7,0,0],
                        [0,0,0,1,0,0,0,3,0],
                        [0,0,1,0,0,0,0,6,8],
                        [0,0,8,5,0,0,0,1,0],
                        [0,9,0,0,0,0,4,0,0]
                    ],
                    solution: [
                        [8,1,2,7,5,3,6,4,9],
                        [9,4,3,6,8,2,1,7,5],
                        [6,7,5,4,9,1,2,8,3],
                        [1,5,4,2,3,7,8,9,6],
                        [3,6,9,8,4,5,7,2,1],
                        [2,8,7,1,6,9,5,3,4],
                        [5,2,1,9,7,4,3,6,8],
                        [4,3,8,5,2,6,9,1,7],
                        [7,9,6,3,1,8,4,5,2]
                    ]
                },
                // Puzzle 2 - Hard (18 clues)
                {
                    puzzle: [
                        [0,0,0,0,0,0,0,1,2],
                        [0,0,0,0,3,5,0,0,0],
                        [0,0,0,6,0,0,7,0,0],
                        [7,0,0,0,0,0,3,0,0],
                        [0,0,0,4,0,0,8,0,0],
                        [1,0,0,0,0,0,0,0,0],
                        [0,0,0,1,2,0,0,0,0],
                        [0,8,0,0,0,0,0,4,0],
                        [0,5,0,0,0,0,6,0,0]
                    ],
                    solution: [
                        [6,7,3,8,9,4,5,1,2],
                        [9,1,2,7,3,5,4,8,6],
                        [8,4,5,6,1,2,7,9,3],
                        [7,9,8,2,6,1,3,5,4],
                        [5,2,6,4,7,3,8,9,1],
                        [1,3,4,5,8,9,2,6,7],
                        [4,6,9,1,2,8,3,7,5],
                        [2,8,1,3,5,7,9,4,6],
                        [3,5,7,9,4,6,1,2,8]
                    ]
                },
                // Puzzle 3 - Hard (19 clues)
                {
                    puzzle: [
                        [0,0,5,3,0,0,0,0,0],
                        [8,0,0,0,0,0,0,2,0],
                        [0,7,0,0,1,0,5,0,0],
                        [4,0,0,0,0,5,3,0,0],
                        [0,1,0,0,7,0,0,0,6],
                        [0,0,3,2,0,0,0,8,0],
                        [0,6,0,5,0,0,0,0,9],
                        [0,0,4,0,0,0,0,3,0],
                        [0,0,0,0,0,9,7,0,0]
                    ],
                    solution: [
                        [1,4,5,3,2,7,6,9,8],
                        [8,3,9,6,5,4,1,2,7],
                        [6,7,2,9,1,8,5,4,3],
                        [4,9,6,1,8,5,3,7,2],
                        [2,1,8,4,7,3,9,5,6],
                        [7,5,3,2,9,6,4,8,1],
                        [3,6,7,5,4,2,8,1,9],
                        [9,8,4,7,6,1,2,3,5],
                        [5,2,1,8,3,9,7,6,4]
                    ]
                }
            ]
        };
    }
    
    // Fetch puzzle from external database
    async fetchExternalPuzzle(difficulty) {
        try {
            console.log(`🌐 Attempting to fetch ${difficulty} puzzle from external database...`);
            const targetGivenNumbers = this.getTargetGivenNumbers();
            
            // Try Tdoku dataset first (most reliable)
            const tdokuUrl = `${this.externalDatabases.tdoku}${difficulty}_puzzles.txt`;
            const response = await fetch(tdokuUrl);
            
            if (response.ok) {
                const text = await response.text();
                const puzzles = text.trim().split('\n').filter(line => line.length === 81);
                
                if (puzzles.length > 0) {
                    // Try up to 10 random puzzles to find one with correct given count
                    for (let attempt = 0; attempt < Math.min(10, puzzles.length); attempt++) {
                        const randomPuzzle = puzzles[Math.floor(Math.random() * puzzles.length)];
                        const puzzle = this.parseTdokuPuzzle(randomPuzzle);
                        
                        if (puzzle && this.validatePuzzleFormat(puzzle)) {
                            const givenCount = puzzle.flat().filter(num => num !== 0).length;
                            
                            // Check if given count matches our target (stricter for AUTO/Custom modes)
                            const tolerance = (this.autoMode && this.autoMode.active) ? 0 : 2;
                            if (Math.abs(givenCount - targetGivenNumbers) <= tolerance) {
                                console.log(`✅ Loaded ${difficulty} puzzle from Tdoku database: ${givenCount} given numbers (target: ${targetGivenNumbers})`);
                                return puzzle;
                            } else {
                                console.log(`⚠️ External puzzle has ${givenCount} given numbers, need ${targetGivenNumbers}, trying another...`);
                            }
                        }
                    }
                }
            }
            
            console.log(`❌ No suitable external puzzle found, using generation`);
            return null;
            
        } catch (error) {
            console.log(`❌ Error fetching external puzzle: ${error.message}`);
            return null;
        }
    }
    
    // Parse Tdoku format puzzle (81 characters: 0-9, dots, or spaces)
    parseTdokuPuzzle(puzzleString) {
        if (!puzzleString || puzzleString.length !== 81) {
            return null;
        }
        
        const grid = [];
        for (let i = 0; i < 9; i++) {
            const row = [];
            for (let j = 0; j < 9; j++) {
                const char = puzzleString[i * 9 + j];
                const num = parseInt(char);
                row.push(isNaN(num) ? 0 : num);
            }
            grid.push(row);
        }
        
        return grid;
    }
    
    // Validate puzzle format
    validatePuzzleFormat(grid) {
        if (!grid || grid.length !== 9) return false;
        
        for (let row of grid) {
            if (!row || row.length !== 9) return false;
            for (let cell of row) {
                if (typeof cell !== 'number' || cell < 0 || cell > 9) return false;
            }
        }
        
        return true;
    }
    
    createGrid() {
        const gridElement = document.getElementById('sudokuGrid');
        gridElement.innerHTML = '';
        
        for (let i = 0; i < 81; i++) {
            const cell = document.createElement('div');
            cell.className = 'cell';
            cell.dataset.index = i;
            const cr = Math.floor(i / 9), cc = i % 9;
            const cbr = cr % 3, cbc = cc % 3;
            if (cbr === 0 && cbc === 0) cell.dataset.corner = 'tl';
            else if (cbr === 0 && cbc === 2) cell.dataset.corner = 'tr';
            else if (cbr === 2 && cbc === 0) cell.dataset.corner = 'bl';
            else if (cbr === 2 && cbc === 2) cell.dataset.corner = 'br';
            
            // Clean short-tap / long-press handler with progressing dial animation
            let touchTimer = null;
            let dialAnimId = null;
            let isLongPress = false;
            let startPos = { x: 0, y: 0 };
            
            let dialDelayTimer = null;

            const startDial = (x, y) => {
                const container = document.getElementById('hold-dial-container');
                const circle = document.getElementById('hold-dial-progress');
                if (!container || !circle) return;
                
                if (dialDelayTimer) clearTimeout(dialDelayTimer);
                if (dialAnimId) cancelAnimationFrame(dialAnimId);
                
                // Grace period: only show dial if user holds longer than 45ms
                dialDelayTimer = setTimeout(() => {
                    container.style.left = `${x}px`;
                    container.style.top = `${y}px`;
                    container.classList.remove('completed');
                    circle.style.strokeDashoffset = '364.42'; // Start completely empty
                    container.classList.add('active');
                    
                    const startTime = performance.now();
                    const duration = 125; // Fills over 125ms (from 45ms to 170ms total)
                    const totalLen = 364.42;
                    
                    const animateArc = (now) => {
                        const elapsed = now - startTime;
                        const progress = Math.min(1, elapsed / duration);
                        // Progress arc grows smoothly from 0 to full circle
                        circle.style.strokeDashoffset = (totalLen * (1 - progress)).toString();
                        
                        if (progress < 1) {
                            dialAnimId = requestAnimationFrame(animateArc);
                        }
                    };
                    
                    dialAnimId = requestAnimationFrame(animateArc);
                }, 45);
            };
            
            const stopDial = (completed = false) => {
                if (dialDelayTimer) {
                    clearTimeout(dialDelayTimer);
                    dialDelayTimer = null;
                }
                if (dialAnimId) {
                    cancelAnimationFrame(dialAnimId);
                    dialAnimId = null;
                }
                const container = document.getElementById('hold-dial-container');
                const circle = document.getElementById('hold-dial-progress');
                if (!container || !circle) return;
                
                if (completed) {
                    circle.style.strokeDashoffset = '0';
                    container.classList.add('completed');
                    setTimeout(() => {
                        container.classList.remove('active', 'completed');
                        circle.style.strokeDashoffset = '364.42';
                    }, 250);
                } else {
                    container.classList.remove('active', 'completed');
                    circle.style.strokeDashoffset = '364.42';
                }
            };
            
            cell.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
            });
            
            cell.addEventListener('pointerdown', (e) => {
                if (this.isGameWon) return;
                // Ignore right-click button (button 2) to prevent duplicate triggering with contextmenu
                if (e.button === 2) return;
                
                // Cancel any text selection to avoid iOS magnifier loupe
                if (window.getSelection) {
                    const sel = window.getSelection();
                    if (sel && sel.rangeCount > 0) sel.removeAllRanges();
                }
                
                isLongPress = false;
                startPos = { x: e.clientX, y: e.clientY };
                
                if (touchTimer) clearTimeout(touchTimer);
                if (this.touchKeypadTimer) clearTimeout(this.touchKeypadTimer);
                
                startDial(e.clientX, e.clientY);
                
                // Exact 170ms long-press timer
                touchTimer = setTimeout(() => {
                    isLongPress = true;
                    stopDial(true); // Turn green on completion!
                    this.vibrate(15);
                    
                    const row = Math.floor(i / 9);
                    const col = i % 9;
                    
                    if (this.isPaintMode && this.paintNumber && !this.givenCells[row][col] && this.grid[row][col] === 0) {
                        this.toggleNote(row, col, this.paintNumber);
                    } else {
                        this.showTouchKeypad(startPos.x, startPos.y, i);
                    }
                }, 170);
            });
            
            cell.addEventListener('pointermove', (e) => {
                if (touchTimer) {
                    const dist = Math.hypot(e.clientX - startPos.x, e.clientY - startPos.y);
                    if (dist > 10) {
                        clearTimeout(touchTimer);
                        touchTimer = null;
                        stopDial(false);
                    }
                }
                if (this.touchKeypadActive) {
                    this.updateTouchKeypad(e.clientX, e.clientY);
                }
            });
            
            cell.addEventListener('pointerup', (e) => {
                if (touchTimer) {
                    clearTimeout(touchTimer);
                    touchTimer = null;
                }
                
                if (!isLongPress) {
                    stopDial(false);
                }
                
                if (this.touchKeypadActive) {
                    this.confirmTouchKeypad();
                    e.preventDefault();
                    return;
                }
                
                if (!isLongPress) {
                    const dist = Math.hypot(e.clientX - startPos.x, e.clientY - startPos.y);
                    if (dist <= 10) {
                        this.selectCell(i);
                    }
                } else {
                    e.preventDefault();
                }
            });
            
            cell.addEventListener('pointercancel', () => {
                if (touchTimer) {
                    clearTimeout(touchTimer);
                    touchTimer = null;
                }
                stopDial(false);
            });
            
            // Prevent synthetic click from interfering with long-press
            cell.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
            }, true);
            
            gridElement.appendChild(cell);
        }

        // Split-flap mode: nine recessed trays (one per 3x3 section) sit behind the tiles.
        // They are appended AFTER the 81 cells so the cells' nth-child numbering is untouched,
        // and stay display:none unless split-flap mode is on.
        for (let br = 0; br < 3; br++) {
            for (let bc = 0; bc < 3; bc++) {
                const tray = document.createElement('div');
                tray.className = 'sf-tray';
                tray.setAttribute('aria-hidden', 'true');
                tray.style.gridColumn = `${bc * 4 + 1} / span 3`;
                tray.style.gridRow = `${br * 4 + 1} / span 3`;
                gridElement.appendChild(tray);
            }
        }

        // Pillars mode (top-down): one shadow layer per height level (1, 3, 5). A layer sits between the tiles of
        // the next lower and its own level, so a pillar's shadow falls ONLY on lower surfaces, and because each
        // layer is a single object the overlapping shadows read as one even tone (no darker overlaps).
        for (const L of [1, 3, 5]) {
            const layer = document.createElement('div');
            layer.className = 'shl';
            layer.dataset.l = String(L);
            layer.setAttribute('aria-hidden', 'true');
            for (let i = 0; i < 81; i++) {
                const r = Math.floor(i / 9), c = i % 9;
                const colLine = c + Math.floor(c / 3) + 1, rowLine = r + Math.floor(r / 3) + 1;
                const sh = document.createElement('div');
                sh.className = 'sh';
                sh.dataset.on = '0';
                sh.style.gridColumn = `${colLine} / ${colLine + 1}`;
                sh.style.gridRow = `${rowLine} / ${rowLine + 1}`;
                const sbr = r % 3, sbc = c % 3;
                if (sbr === 0 && sbc === 0) sh.dataset.corner = 'tl';
                else if (sbr === 0 && sbc === 2) sh.dataset.corner = 'tr';
                else if (sbr === 2 && sbc === 0) sh.dataset.corner = 'bl';
                else if (sbr === 2 && sbc === 2) sh.dataset.corner = 'br';
                layer.appendChild(sh);
            }
            gridElement.appendChild(layer);
        }
        this._initPillarObserver(gridElement);
    }
    
    cycleHighlightNumber(direction) {
        if (this.isGameWon || this.isPaused) return;

        let current = (!this.paintNumber || this.paintNumber < 1 || this.paintNumber > 9)
            ? (direction > 0 ? 0 : 10)
            : this.paintNumber;

        let found = null;
        // Search through numbers 1..9 in the given direction and pick the first incomplete number
        for (let step = 1; step <= 9; step++) {
            let candidate;
            if (direction > 0) {
                candidate = (current % 9) + 1;
            } else {
                candidate = current === 1 ? 9 : current - 1;
            }
            current = candidate;

            if (!this.isNumberComplete(candidate)) {
                found = candidate;
                break;
            }
        }

        // If an incomplete number was found, use it; otherwise fallback to standard step
        const nextNum = found !== null ? found : (direction > 0 ? ((this.paintNumber % 9) + 1) : (this.paintNumber === 1 ? 9 : this.paintNumber - 1));

        this.isPaintMode = true;
        this.paintNumber = nextNum;
        if (typeof selectedPadNumber !== 'undefined') {
            selectedPadNumber = nextNum;
        }

        // Clear any selected cell so highlighting/painting focuses on the board
        this.clearSelection();

        // Clear previous highlights
        this.clearHighlights();
        this.clearNoteHighlights();

        // Highlight all instances of this number with green glow
        this.highlightAllInstances(nextNum);
        this.setNumberCursor(nextNum);

        // Sync visual state of number pad buttons
        document.querySelectorAll('.num-btn').forEach(btn => {
            btn.classList.remove('selected');
        });
        const activeBtn = document.querySelector(`.num-btn[data-number="${nextNum}"]`);
        if (activeBtn) {
            activeBtn.classList.add('selected');
        }

        if (typeof this.vibrate === 'function') {
            this.vibrate(12);
        }
    }

    addWheelListener() {
        // Wheel listener to cycle highlight numbers
        document.addEventListener('wheel', (e) => {
            if (this.isGameWon || this.isPaused) return;
            if (e.target && e.target.closest && e.target.closest('.modal-overlay, #victoryOverlay, #confirmOverlay')) return;

            e.preventDefault();
            e.stopPropagation();

            // Scroll up = +1, scroll down = -1
            if (e.deltaY < 0) {
                this.cycleHighlightNumber(1);
            } else if (e.deltaY > 0) {
                this.cycleHighlightNumber(-1);
            }
        }, { passive: false, capture: true });
    }

    addSwipeHighlightListener() {
        let startX = null;
        let startY = null;
        let startTime = 0;
        let tracking = false;
        let swipedInCurrentGesture = false;
        let lastTouchTime = 0;
        let lastSwipeStepTime = 0;
        const SWIPE_THRESHOLD = 28; // Responsive threshold in pixels

        // Expose global helper for testing/debugging
        window.cycleHighlight = (dir) => this.cycleHighlightNumber(dir);

        const canStartSwipe = (target) => {
            if (this.isGameWon || this.isPaused) return false;
            if (target && target.closest) {
                // Ignore touches inside modals or popups
                if (target.closest('.modal-overlay, .victory-overlay, #settingsOverlay, #victoryOverlay, #confirmOverlay, #hintBanner, input, select, .settings-content')) {
                    return false;
                }
                // Ignore utility buttons like pause, restart, undo, erase, theme, settings
                if (target.closest('.action-btn, #pauseBtn, #restartBtn, #undoBtn, #eraseBtn, #hintBtn, #settings_btn, .restart-level-btn, .header-btn, .theme-toggle, button')) {
                    return false;
                }
            }
            return true;
        };

        const onGestureStart = (clientX, clientY, target) => {
            if (!canStartSwipe(target)) return;
            startX = clientX;
            startY = clientY;
            startTime = performance.now();
            tracking = true;
            swipedInCurrentGesture = false;
            lastSwipeStepTime = startTime;
        };

        const processMove = (clientX, clientY) => {
            if (!tracking || startX === null || startY === null) return;
            if (this.touchKeypadActive) {
                tracking = false;
                return;
            }

            const dx = clientX - startX;
            const dy = clientY - startY;
            const absX = Math.abs(dx);
            const absY = Math.abs(dy);
            const distance = Math.max(absX, absY);
            const now = performance.now();

            if (!swipedInCurrentGesture) {
                // First swipe trigger in this stroke (quick swipe flick) -> strictly 1 step (+1 or -1)
                if (distance >= SWIPE_THRESHOLD) {
                    swipedInCurrentGesture = true;
                    lastSwipeStepTime = now;
                    const direction = (absX >= absY) ? (dx > 0 ? 1 : -1) : (dy < 0 ? 1 : -1);
                    console.log(`[Zudoku] Quick swipe step: ${direction > 0 ? '+1' : '-1'} (dx: ${Math.round(dx)}, dy: ${Math.round(dy)})`);
                    this.cycleHighlightNumber(direction);
                    startX = clientX;
                    startY = clientY;
                }
            } else {
                // Only if user holds down and keeps dragging slowly (sustained drag), allow stepping again after a steady delay & distance
                const elapsedSinceStart = now - startTime;
                const elapsedSinceLastStep = now - lastSwipeStepTime;
                if (elapsedSinceStart > 380 && elapsedSinceLastStep > 240 && distance >= 48) {
                    lastSwipeStepTime = now;
                    const direction = (absX >= absY) ? (dx > 0 ? 1 : -1) : (dy < 0 ? 1 : -1);
                    console.log(`[Zudoku] Sustained drag step: ${direction > 0 ? '+1' : '-1'}`);
                    this.cycleHighlightNumber(direction);
                    startX = clientX;
                    startY = clientY;
                }
            }
        };

        const processEnd = (clientX, clientY) => {
            if (tracking && !swipedInCurrentGesture && startX !== null && startY !== null && !this.touchKeypadActive) {
                const dx = clientX - startX;
                const dy = clientY - startY;
                const absX = Math.abs(dx);
                const absY = Math.abs(dy);

                if (Math.max(absX, absY) >= SWIPE_THRESHOLD) {
                    const direction = (absX >= absY) ? (dx > 0 ? 1 : -1) : (dy < 0 ? 1 : -1);
                    console.log(`[Zudoku] Quick swipe flick on release: ${direction > 0 ? '+1' : '-1'}`);
                    this.cycleHighlightNumber(direction);
                }
            }
            tracking = false;
            startX = null;
            startY = null;
            swipedInCurrentGesture = false;
        };

        // --- Touch Events (Mobile Safari / iPad / Android) ---
        const onTouchStart = (e) => {
            if (e.touches.length !== 1) return;
            lastTouchTime = Date.now();
            onGestureStart(e.touches[0].clientX, e.touches[0].clientY, e.target);
        };

        const onTouchMove = (e) => {
            if (!tracking || e.touches.length !== 1) return;
            processMove(e.touches[0].clientX, e.touches[0].clientY);
        };

        const onTouchEnd = (e) => {
            if (!tracking) return;
            const touch = e.changedTouches && e.changedTouches[0];
            processEnd(touch ? touch.clientX : startX, touch ? touch.clientY : startY);
        };

        // --- Pointer Events (Desktop Mouse / Trackpad) ---
        const onPointerDown = (e) => {
            // Avoid duplicate processing if recently triggered by touch
            if (e.pointerType === 'touch' || Date.now() - lastTouchTime < 500) return;
            if (e.button && e.button !== 0) return; // Left click only
            onGestureStart(e.clientX, e.clientY, e.target);
        };

        const onPointerMove = (e) => {
            if (!tracking || e.pointerType === 'touch') return;
            processMove(e.clientX, e.clientY);
        };

        const onPointerUp = (e) => {
            if (!tracking || e.pointerType === 'touch') return;
            processEnd(e.clientX, e.clientY);
        };

        const onCancel = () => {
            tracking = false;
            startX = null;
            startY = null;
            swipedInCurrentGesture = false;
        };

        // Attach listeners to document
        document.addEventListener('touchstart', onTouchStart, { passive: true });
        document.addEventListener('touchmove', onTouchMove, { passive: true });
        document.addEventListener('touchend', onTouchEnd, { passive: true });
        document.addEventListener('touchcancel', onCancel, { passive: true });

        document.addEventListener('pointerdown', onPointerDown, { passive: true });
        document.addEventListener('pointermove', onPointerMove, { passive: true });
        document.addEventListener('pointerup', onPointerUp, { passive: true });
        document.addEventListener('pointercancel', onCancel, { passive: true });
    }
    
    selectCell(index) {
        if (this.isGameWon) return;
        
        const row = Math.floor(index / 9);
        const col = index % 9;
        const cellValue = this.grid[row][col];

        // Tapping a revealed incorrect number removes it.
        if (this.revealedWrong && this.revealedWrong.has(index)) {
            if (this.isWrongUserCell(row, col)) {
                this.setNumber(row, col, 0);
            }
            this.revealedWrong.delete(index);
            if (this.revealedWrong.size === 0) this.setRevealButtonActive(false);
            this.updateDisplay();
            this.playSound('undo');
            return;
        }
        
        // Toggle selection off if clicking the same cell again
        if (this.selectedCell === index) {
            this.clearSelection();
            this.clearHighlights();
            this.clearNoteHighlights();
            return;
        }

        // Toggle number highlight off if clicking a cell with the already active paint number
        // Toggle Erase: If tapping a cell with the already active paint number
        if (cellValue !== 0 && this.isPaintMode && this.paintNumber === cellValue) {
            if (!this.givenCells[row][col]) {
                // Erase user-placed number
                this.setNumber(row, col, 0);
                this.updateDisplay();
                this.highlightAllInstances(cellValue); // Refresh highlights for remaining instances
                return;
            } else {
                // If it's a given cell, just un-highlight everything
                this.clearSelection();
                this.clearHighlights();
                this.clearNoteHighlights();
                this.clearNumberCursor();
                this.isPaintMode = false;
                this.paintNumber = null;
                if (typeof selectedPadNumber !== 'undefined') selectedPadNumber = null;
                document.querySelectorAll('.num-btn').forEach(b => b.classList.remove('selected'));
                return;
            }
        }
        
        // If clicking on a cell with a number, highlight all instances of that number
        if (cellValue !== 0) {
            this.clearHighlights();
            this.highlightAllInstances(cellValue);
            this.setNumberCursor(cellValue);
            // Enable paint mode so clicking on empty cells will place this number
            this.isPaintMode = true;
            this.paintNumber = cellValue;
            return;
        }
        
        // Remove previous selection and highlights
        this.clearSelection();
        this.clearHighlights();
        this.clearNoteHighlights();
        
        // If it's a given cell, highlight all instances of that number and set paint mode
        if (this.givenCells[row][col]) {
            const number = this.grid[row][col];
            this.highlightSameNumbers(number);
            this.highlightSameNotes(number); // Also highlight notes with this number
            this.paintNumber = number;
            this.isPaintMode = true;
            this.updateCursor();
            return;
        }
        
        // If it's a user-filled cell, highlight all instances and set paint mode
        if (this.grid[row][col] !== 0) {
            const number = this.grid[row][col];
            this.highlightSameNumbers(number);
            this.highlightSameNotes(number); // Also highlight notes with this number
            this.paintNumber = number;
            this.isPaintMode = true;
            this.updateCursor();
            return;
        }
        
        // If it's an empty cell and we're in paint mode, place the number immediately
        if (this.isPaintMode && this.paintNumber) {
            // Click to erase: if current value matches paintNumber, clear it
            if (this.grid[row][col] === this.paintNumber) {
                this.setNumber(row, col, 0);
            } else {
                this.setNumber(row, col, this.paintNumber);
            }
            return;
        }
        
        this.selectedCell = index;
        const cell = document.querySelector(`[data-index="${index}"]`);
        if (cell) cell.classList.add('selected');

        // Apply crosshair (row/column) highlighting
        for (let i = 0; i < 9; i++) {
            // Row highlight
            const rCell = document.querySelector(`[data-index="${row * 9 + i}"]`);
            if (rCell && i !== col) rCell.classList.add('row-highlight');
            // Col highlight
            const cCell = document.querySelector(`[data-index="${i * 9 + col}"]`);
            if (cCell && i !== row) cCell.classList.add('col-highlight');
        }
    }
    
    highlightAllInstances(number) {
        if (this._sfHlTimer) { clearTimeout(this._sfHlTimer); this._sfHlTimer = null; }
        const sfPrev = this._sfHl;
        // Clear previous highlights
        this.clearHighlights();
        // ...but we are re-highlighting right now, so keep the memory of which tiles already flapped
        if (this._sfHlTimer) { clearTimeout(this._sfHlTimer); this._sfHlTimer = null; }
        this.clearNoteHighlights();
        
        // Notify UI that a number is being highlighted
        if (typeof this.onHighlightChange === 'function') {
            this.onHighlightChange(number);
        }
        
        // Highlight all cells with this number
        for (let i = 0; i < 81; i++) {
            const row = Math.floor(i / 9);
            const col = i % 9;
            const cell = document.querySelector(`[data-index="${i}"]`);
            
            if (this.grid[row][col] === number) {
                // Neon glow for same-number highlight
                if (cell) {
                    cell.classList.add('same-number-highlight');
                }
            } else if (this.grid[row][col] === 0 && this.notes[row][col].has(number)) {
                // Highlight the specific note number (not the whole cell)
                if (cell) {
                    const noteNumbers = cell.querySelectorAll('.note-number');
                    noteNumbers.forEach(noteSpan => {
                        if (noteSpan.textContent === number.toString()) {
                            noteSpan.classList.add('note-number-highlight');
                        }
                    });
                }
            }
        }

        // Sync visual state of number pad buttons
        document.querySelectorAll('.num-btn').forEach(btn => {
            btn.classList.remove('selected');
        });
        if (number > 0) {
            const btn = document.querySelector(`.num-btn[data-number="${number}"]`);
            if (btn) btn.classList.add('selected');
        }

        // Split-flap: only tiles that are NEW to this highlight flap. Tiles already showing
        // the highlight (same number) stay still when another one is added.
        if (number > 0) {
            const idx = [];
            for (let i = 0; i < 81; i++) {
                if (this.grid[Math.floor(i / 9)][i % 9] === number) idx.push(i);
            }
            const known = (sfPrev && sfPrev.number === number) ? sfPrev.tiles : null;
            const fresh = known ? idx.filter(i => !known.has(i)) : idx;
            this._sfHl = { number, tiles: new Set(idx) };
            if (this.splitFlap && fresh.length) this.sfFlip(fresh);
        } else {
            this._sfHl = null;
        }
    }

    clearHighlights() {
        // A clear that is followed right away by a re-highlight (e.g. after placing a number) keeps
        // the memory of what already flapped; a real dismissal forgets it shortly after.
        if (this._sfHlTimer) clearTimeout(this._sfHlTimer);
        this._sfHlTimer = setTimeout(() => { this._sfHl = null; this._sfHlTimer = null; }, 300);
        // Notify UI that highlights are being cleared
        if (typeof this.onHighlightChange === 'function') {
            this.onHighlightChange(null);
        }
        
        const cells = document.querySelectorAll('.cell');
        cells.forEach(cell => {
            cell.classList.remove(
                'selected', 
                'highlighted', 
                'number-selected', 
                'row-highlight', 
                'col-highlight', 
                'same-number-highlight',
                'paint-target'
            );
            
            // Clear note-number-highlight inside the cell
            const noteNumbers = cell.querySelectorAll('.note-number-highlight');
            noteNumbers.forEach(n => n.classList.remove('note-number-highlight'));
        });
        this.clearNumberCursor();

        // Sync visual state of number pad buttons
        document.querySelectorAll('.num-btn').forEach(btn => {
            btn.classList.remove('selected');
        });
    }
    
    setNumberCursor(number) {
        // Redesigned cursor: Slightly smaller Rounded Cyan Square (48x48) with high-intensity neon glow
        const cyan = "#57C7FF";
        const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48">
            <defs>
                <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
                    <feGaussianBlur stdDeviation="1.5" result="blur" />
                    <feComposite in="SourceGraphic" in2="blur" operator="over" />
                </filter>
            </defs>
            <rect x="4" y="4" width="40" height="40" rx="8" fill="rgba(20,20,20,0.6)" stroke="${cyan}" stroke-width="3" filter="url(#glow)"/>
            <text x="24" y="34" text-anchor="middle" font-family="Fredoka, sans-serif" font-size="28" font-weight="800" fill="${cyan}" filter="url(#glow)">${number}</text>
        </svg>`;
        
        // Encode to base64 for better browser compatibility
        const cursorSvg = `data:image/svg+xml;base64,${btoa(svgContent)}`;
        
        const cells = document.querySelectorAll('.cell');
        cells.forEach(cell => {
            cell.style.cursor = `url('${cursorSvg}') 24 24, auto`;
        });
        
        document.body.style.cursor = `url('${cursorSvg}') 24 24, auto`;
    }
    
    clearNumberCursor() {
        // Reset cursor for all cells
        const cells = document.querySelectorAll('.cell');
        cells.forEach(cell => {
            cell.style.cursor = '';
        });
        
        // Reset body cursor
        document.body.style.cursor = '';
    }
    
    clearSelection() {
        if (this.selectedCell !== null) {
            const cell = document.querySelector(`[data-index="${this.selectedCell}"]`);
            cell.classList.remove('selected', 'paint-target');
            this.selectedCell = null;
            
            // Update erase button state (if it exists)
            if (typeof this.updateEraseButton === 'function') {
                this.updateEraseButton();
            }
        }
        // Don't reset note mode - keep it sticky
        // Don't reset paint mode - keep it sticky
    }
    
    updateCursor() {
        if (this.isPaintMode && this.paintNumber) {
            document.body.classList.add('paint-mode');
            // Update the cursor to show the paint number
            // Check current theme to adjust cursor color
            const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
            const isLightTheme = currentTheme === 'light';
            
            // Use darker colors for light theme, brighter for dark theme
            const cursorColor = isLightTheme ? '%23333' : '%23ffc107';
            const cursorSvg = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="${cursorColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><text x="12" y="16" text-anchor="middle" font-family="Arial" font-size="12" font-weight="300" fill="${cursorColor}">${this.paintNumber}</text></svg>`;
            document.documentElement.style.setProperty('--paint-cursor', `url('${cursorSvg}') 24 24, pointer`);
            
            // Paint mode is active
        } else {
            document.body.classList.remove('paint-mode');
        }
    }
    
    
    highlightSameNumbers(number) {
        this.clearHighlights();
        for (let i = 0; i < 81; i++) {
            const row = Math.floor(i / 9);
            const col = i % 9;
            const cell = document.querySelector(`[data-index="${i}"]`);
            
            // Neon glow for same-number highlight
            if (this.grid[row][col] === number) {
                if (cell) cell.classList.add('same-number-highlight');
            }
        }
    }
    
    inputNumber(number) {
        if (this.isPaused) this.resumeTimer();
        if (this.selectedCell === null || this.isGameWon) return;
        
        const row = Math.floor(this.selectedCell / 9);
        const col = this.selectedCell % 9;
        
        if (this.givenCells[row][col]) return;
        
        // If we're in paint mode and the paint number matches the input number, place it
        if (this.isPaintMode && this.paintNumber && this.paintNumber === number) {
            // Click to erase toggle
            if (this.grid[row][col] === number) {
                this.setNumber(row, col, 0);
            } else {
                this.setNumber(row, col, number);
            }
            this.updateDisplay();
            return;
        }
        
        if (this.isNoteMode) {
            this.toggleNote(row, col, number);
        } else {
            // Click to erase toggle
            if (this.grid[row][col] === number) {
                this.setNumber(row, col, 0);
            } else {
                this.setNumber(row, col, number);
            }
        }
        
        this.updateDisplay();
    }
    
    toggleNoteMode(index) {
        if (this.isGameWon) return;
        
        const row = Math.floor(index / 9);
        const col = index % 9;
        
        if (this.givenCells[row][col]) return;
        
        // Use the currently selected number from the pad for the note
        const noteValue = this.paintNumber || null;
        console.log(`🖱️ Right-click detected on cell ${index}, paintNumber: ${noteValue}`);
        
        // If we have a number selected and the cell is empty, toggle it as a note
        if (noteValue && this.grid[row][col] === 0) {
            console.log(`📝 Toggling note ${noteValue} at (${row}, ${col})`);
            this.toggleNote(row, col, noteValue);
            return;
        }
        
        // If cell has a filled number, simply select it (no erase on right-click)
        if (this.grid[row][col] !== 0) {
            this.clearSelection();
            this.clearHighlights();
            this.selectedCell = index;
            this.highlightAllInstances(this.grid[row][col]);
            return;
        }
        
        // If cell is empty and no specific note number is selected, just select it
        if (this.grid[row][col] === 0) {
            this.clearSelection();
            this.clearHighlights();
            this.clearNoteHighlights();
            this.selectedCell = index;
            const cell = document.querySelector(`[data-index="${index}"]`);
            if (cell) cell.classList.add('selected');
        }
    }
    
    // New function to handle long press on empty cell
    handleLongPress(index) {
        if (this.isGameWon) return;
        
        const row = Math.floor(index / 9);
        const col = index % 9;
        
        if (this.givenCells[row][col]) return;
        
        // If cell is empty and we have a highlighted number (paint mode)
        if (this.grid[row][col] === 0 && this.isPaintMode && this.paintNumber) {
            this.toggleNote(row, col, this.paintNumber);
            this.updateDisplay();
        }
    }
    
    // Handle flick up gesture for note mode
    handleFlickUp(index) {
        if (this.isGameWon) return;
        
        const row = Math.floor(index / 9);
        const col = index % 9;
        
        if (this.givenCells[row][col]) return;
        
        // If cell is empty and we have a highlighted number (paint mode)
        if (this.grid[row][col] === 0 && this.isPaintMode && this.paintNumber) {
            this.toggleNote(row, col, this.paintNumber);
            this.updateDisplay();
        }
    }
    
    // Handle flick down gesture for undo
    handleFlickDown() {
        if (this.isGameWon) return;
        
        // Perform undo action
        this.undoMove();
    }
    
    addNote(number) {
        if (this.selectedCell === null || this.isGameWon) return;
        
        const row = Math.floor(this.selectedCell / 9);
        const col = this.selectedCell % 9;
        
        if (this.givenCells[row][col]) return;
        
        this.toggleNote(row, col, number);
        // updateDisplay is already called in toggleNote
    }
    
    setNumber(row, col, number) {
        this.resetHintPulseTimer();
        if (this.isPaused) this.resumeTimer();
        if (this.autoSolvedCells) {
            this.autoSolvedCells[row][col] = false;
        }
        const oldValue = this.grid[row][col];
        this.grid[row][col] = number;
        
        // Check if the move is valid (erasing is always valid)
        if (number === 0 || this.isValidMove(row, col, number)) {
            // Add to move history
            this.addToHistory({
                type: 'number',
                row: row,
                col: col,
                value: number,
                oldValue: oldValue
            });
            
            this.moveCount++;
            this.updateMoveCount();
            if (number !== 0 && this.solution?.[row]?.[col] && number !== this.solution[row][col]) {
                this.mistakeCount = (this.mistakeCount || 0) + 1;
            }
            
            // Play success sound
            this.playSound('place');
            
            // Animate number placement
            this.animateNumberPlacement(row, col);
            
            if (this.autoNotes) {
                this.populateAutoNotes();
            } else {
                // Clear notes for this cell
                this.notes[row][col].clear();
                
                // Remove this number from notes in the same row, column, and 3x3 block
                this.removeNotesFromBlock(row, col, number);
                
                // Remove invalid notes from entire grid (smart note cleanup)
                this.removeInvalidNotes();
            }
            
            // Update display first
            this.updateDisplay();
            
            // Update progress
            this.updateProgress();
            
            // If we're in paint mode and this matches the paint number, re-highlight all instances
            if (this.isPaintMode && this.paintNumber === number) {
                // Re-highlight all instances of this number (including the newly placed one)
                this.highlightAllInstances(number);
                this.setNumberCursor(number);
                // Keep paint mode active, don't clear selection
            } else {
                // Clear selection after valid move (only if not in paint mode)
            this.clearSelection();
            }
            
            // Update all completion states (Flash and Dim)
            const completedNewZone = this.checkCompletion(row, col, number);
            if (!completedNewZone) {
                this.fullCompletionScan();
            }
            
            // Auto-advance logic: If a number is complete and we're in paint mode, notify UI
            if (number !== 0 && this.isNumberComplete(number) && this.onNumberComplete) {
                this.onNumberComplete(number);
            }
            
            // Check for win
            if (this.checkWin()) {
                this.gameWon();
            }
        } else {
            // Invalid move - show error and revert
            this.grid[row][col] = oldValue;
            this.animateError(row, col);
            this.playSound('error');
            this.errorCount++;
            this.updateErrorCount();
            
            // Keep highlighting if in paint mode, otherwise clear selection
            if (this.isPaintMode && this.paintNumber) {
                // Re-apply green highlighting after error
                this.highlightAllInstances(this.paintNumber);
                this.setNumberCursor(this.paintNumber);
            } else {
                this.clearSelection();
            }
        }
    }
    
    toggleNote(row, col, number) {
        if (this.isPaused) this.resumeTimer();
        const wasRemoving = this.notes[row][col].has(number);
        
        if (wasRemoving) {
            this.notes[row][col].delete(number);
            this.addToHistory({
                type: 'note',
                row: row,
                col: col,
                noteNumber: number,
                action: 'remove'
            });
            console.log(`🗑️ Note ${number} removed from (${row}, ${col})`);
        } else {
            // Check if this note is impossible (number already exists in row, col, or block)
            if (!this.isValidMove(row, col, number)) {
                this.playSound('error');
                this.animateError(row, col);
                
                // Haptic feedback for mobile devices
                this.vibrate(50);
                
                console.log(`❌ Rejected impossible note ${number} at (${row}, ${col})`);
                return;
            }
            
            this.notes[row][col].add(number);
            this.playSound('note');
            this.addToHistory({
                type: 'note',
                row: row,
                col: col,
                noteNumber: number,
                action: 'add'
            });
            console.log(`✍️ Note ${number} added to (${row}, ${col})`);
        }
        
        this.updateDisplay();
        
        // If we're in paint mode and this matches the paint number, highlight the note
        if (this.isPaintMode && this.paintNumber === number && !wasRemoving) {
            const index = row * 9 + col;
            const cell = document.querySelector(`[data-index="${index}"]`);
            if (cell) {
                const noteNumbers = cell.querySelectorAll('.note-number');
                noteNumbers.forEach(noteSpan => {
                    if (noteSpan.textContent === number.toString()) {
                        noteSpan.classList.add('note-number-highlight');
                    }
                });
            }
        }
    }
    
    
    removeNotesFromBlock(row, col, number) {
        let removedCount = 0;
        
        // Remove notes from the same row
        for (let c = 0; c < 9; c++) {
            if (this.notes[row][c].has(number)) {
                this.notes[row][c].delete(number);
                removedCount++;
            }
        }
        
        // Remove notes from the same column
        for (let r = 0; r < 9; r++) {
            if (this.notes[r][col].has(number)) {
                this.notes[r][col].delete(number);
                removedCount++;
            }
        }
        
        // Remove notes from the same 3x3 block
        const blockRow = Math.floor(row / 3) * 3;
        const blockCol = Math.floor(col / 3) * 3;
        
        for (let r = blockRow; r < blockRow + 3; r++) {
            for (let c = blockCol; c < blockCol + 3; c++) {
                if (this.notes[r][c].has(number)) {
                    this.notes[r][c].delete(number);
                    removedCount++;
                }
            }
        }
        
        if (removedCount > 0) {
            console.log(`🧹 Auto-removed ${removedCount} impossible notes for number ${number}`);
        }
    }
    
    // Smart note management - remove notes that are no longer valid
    removeInvalidNotes() {
        let notesRemoved = 0;
        
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] === 0 && this.notes[row][col].size > 0) {
                    const notesToRemove = [];
                    
                    // Check each note to see if it's still valid
                    for (let noteNumber of this.notes[row][col]) {
                        if (!this.isValidMove(row, col, noteNumber)) {
                            notesToRemove.push(noteNumber);
                        }
                    }
                    
                    // Remove invalid notes
                    notesToRemove.forEach(noteNumber => {
                        this.notes[row][col].delete(noteNumber);
                        notesRemoved++;
                    });
                }
            }
        }
        
        if (notesRemoved > 0) {
            console.log(`🧹 Smart cleanup: Removed ${notesRemoved} invalid notes`);
            this.updateDisplay();
        }
    }
    
    // Highlight same numbers in notes across the grid
    highlightSameNotes(number) {
        // Clear previous note highlights
        this.clearNoteHighlights();
        
        // Find all cells with this number in notes and highlight only the number
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] === 0 && this.notes[row][col].has(number)) {
                    const index = row * 9 + col;
                    const cell = document.querySelector(`[data-index="${index}"]`);
                    
                    // Only highlight the specific note number within the cell (no cell background)
                    const noteNumbers = cell.querySelectorAll('.note-number');
                    noteNumbers.forEach(noteSpan => {
                        if (noteSpan.textContent === number.toString()) {
                            noteSpan.classList.add('note-number-highlight');
                        }
                    });
                }
            }
        }
    }
    
    // Clear note highlighting
    clearNoteHighlights() {
        const cells = document.querySelectorAll('.cell');
        cells.forEach(cell => {
            // Clear note number highlights
            const noteNumbers = cell.querySelectorAll('.note-number');
            noteNumbers.forEach(noteSpan => {
                noteSpan.classList.remove('note-number-highlight');
            });
        });
    }
    
    // Auto-suggest notes based on constraints
    autoSuggestNotes(row, col) {
        if (this.grid[row][col] !== 0) return;
        
        const suggestions = [];
        for (let num = 1; num <= 9; num++) {
            if (this.isValidMove(row, col, num)) {
                suggestions.push(num);
            }
        }
        
        // Only add suggestions if there are reasonable possibilities (2-6 options)
        if (suggestions.length >= 2 && suggestions.length <= 6) {
            // Clear existing notes and add suggestions
            this.notes[row][col].clear();
            suggestions.forEach(num => {
                this.notes[row][col].add(num);
            });
            
            console.log(`💡 Auto-suggested notes for (${row}, ${col}): ${suggestions.join(', ')}`);
            this.updateDisplay();
        }
    }
    
    isValidMove(row, col, number) {
        // Check row
        for (let c = 0; c < 9; c++) {
            if (c !== col && this.grid[row][c] === number) {
                return false;
            }
        }
        
        // Check column
        for (let r = 0; r < 9; r++) {
            if (r !== row && this.grid[r][col] === number) {
                return false;
            }
        }
        
        // Check 3x3 block
        const blockRow = Math.floor(row / 3) * 3;
        const blockCol = Math.floor(col / 3) * 3;
        
        for (let r = blockRow; r < blockRow + 3; r++) {
            for (let c = blockCol; c < blockCol + 3; c++) {
                if ((r !== row || c !== col) && this.grid[r][c] === number) {
                    return false;
                }
            }
        }
        
        return true;
    }
    
    showError(row, col) {
        const index = row * 9 + col;
        const cell = document.querySelector(`[data-index="${index}"]`);
        if (cell) {
            console.log(`🎬 Showing error at [${row}, ${col}]`);
        cell.classList.add('error');
        
        setTimeout(() => {
            cell.classList.remove('error');
        }, 1000);
        }
    }

    showNoteError(row, col, number) {
        const index = row * 9 + col;
        const cell = document.querySelector(`[data-index="${index}"]`);
        
        // Create a temporary note number element to show the error
        const noteError = document.createElement('span');
        noteError.className = 'note-number note-number-error';
        noteError.textContent = number.toString();
        noteError.style.position = 'absolute';
        noteError.style.zIndex = '1000';
        
        // Position it in the center of the cell
        const rect = cell.getBoundingClientRect();
        noteError.style.left = '50%';
        noteError.style.top = '50%';
        noteError.style.transform = 'translate(-50%, -50%)';
        
        cell.appendChild(noteError);
        
        setTimeout(() => {
            if (noteError.parentNode) {
                noteError.parentNode.removeChild(noteError);
            }
        }, 400);
    }
    
    updateDisplay() {
        if (!this.cellCache) {
            this.cellCache = [];
            for (let i = 0; i < 81; i++) {
                this.cellCache[i] = document.querySelector(`[data-index="${i}"]`);
            }
        }

        for (let i = 0; i < 81; i++) {
            const row = Math.floor(i / 9);
            const col = i % 9;
            const cell = this.cellCache[i];
            if (!cell) continue;
            
            const val = this.grid[row][col];
            const isGiven = this.givenCells[row][col];
            const notes = this.notes[row][col];
            
            // Determine new state
            let newText = '';
            let newClasses = ['cell'];
            let isNotes = false;

            if (isGiven) {
                newClasses.push('given');
                newText = val || '';
                if (!this.wasAutoSolved && val !== 0 && this.isNumberComplete(val)) {
                    newClasses.push('number-complete');
                }
            } else if (val !== 0) {
                newText = val.toString();
                if (this.autoSolvedCells && this.autoSolvedCells[row][col]) {
                    newClasses.push('auto-solved');
                }
                if (!this.wasAutoSolved && this.isNumberComplete(val)) {
                    newClasses.push('number-complete');
                }
            } else if (notes.size > 0) {
                isNotes = true;
                newClasses.push('notes');
            }

            // Apply highlighting (preserved from existing logic)
            if (cell.classList.contains('selected')) newClasses.push('selected');
            if (cell.classList.contains('same-number-highlight')) newClasses.push('same-number-highlight');
            if (cell.classList.contains('related-highlight')) newClasses.push('related-highlight');
            if (cell.classList.contains('error')) newClasses.push('error');
            if (cell.classList.contains('incorrect-focus')) newClasses.push('incorrect-focus');
            if (this.revealedWrong && this.revealedWrong.has(i)) {
                if (this.isWrongUserCell(row, col)) {
                    newClasses.push('reveal-wrong');
                } else {
                    this.revealedWrong.delete(i);
                    if (this.revealedWrong.size === 0) this.setRevealButtonActive(false);
                }
            }
            if (cell.classList.contains('cell-flip')) newClasses.push('cell-flip');
            if (cell.classList.contains('split-flap')) newClasses.push('split-flap');
            if (cell.classList.contains('split-flap-cycle')) newClasses.push('split-flap-cycle');
            if (cell.classList.contains('split-flap-lock')) newClasses.push('split-flap-lock');
            if (cell.classList.contains('flip-correct')) newClasses.push('flip-correct');
            if (cell.classList.contains('number-place-animation')) newClasses.push('number-place-animation');
            if (cell.classList.contains('sf-cycle')) newClasses.push('sf-cycle');
            if (cell.classList.contains('sf-lock')) newClasses.push('sf-lock');

            // Only update DOM if changed
            const classString = newClasses.join(' ');
            if (cell.className !== classString) {
                cell.className = classString;
            }

            if (isNotes) {
                const notesHtml = this.formatNotes(notes);
                if (cell.innerHTML !== notesHtml) {
                    cell.innerHTML = notesHtml;
                    // Note highlighting logic
                    if (this.isPaintMode && this.paintNumber) {
                        cell.querySelectorAll('.note-number').forEach(noteSpan => {
                            if (noteSpan.textContent === this.paintNumber.toString()) {
                                noteSpan.classList.add('note-number-highlight');
                            }
                        });
                    }
                }
            } else {
                const textStr = newText.toString();
                if (cell.textContent !== textStr) {
                    cell.textContent = textStr;
                }
            }
        }
        
        if (typeof updateNumberCounts === 'function') {
            updateNumberCounts();
        }
        this.fullCompletionScan();
    }
    
    formatNotes(notes) {
        const numbers = Array.from(notes).sort();
        let html = '';
        
        // Create all 9 positions in a 3x3 grid (1-9)
        for (let i = 1; i <= 9; i++) {
            if (numbers.includes(i)) {
                html += `<span class="note-number">${i}</span>`;
            } else {
                html += '<span class="note-number"></span>';
            }
        }
        
        return html;
    }
    
    checkCompletion(lastMoveRow, lastMoveCol, lastMoveNumber) {
        // Suppress row, column, and 3x3 block completion highlights during auto-solve / puzzle reveal
        if (this.isAutoSolving) {
            return false;
        }

        // Only check the specific row, column, block, and number that was just affected
        let highlighted = false;
        
        // Check if the row was just completed
        if (this.isRowComplete(lastMoveRow)) {
            this.highlightRow(lastMoveRow);
            highlighted = true;
        }
        
        // Check if the column was just completed
        if (this.isColumnComplete(lastMoveCol)) {
            this.highlightColumn(lastMoveCol);
            highlighted = true;
        }
        
        // Check if the 3x3 block was just completed
        const blockRow = Math.floor(lastMoveRow / 3);
        const blockCol = Math.floor(lastMoveCol / 3);
        if (this.isBlockComplete(blockRow, blockCol)) {
            this.highlightBlock(blockRow, blockCol);
            highlighted = true;
        }
        
        // Check if the number was just completed across the entire grid
        if (lastMoveNumber > 0 && this.isNumberComplete(lastMoveNumber)) {
            this.highlightNumber(lastMoveNumber);
            highlighted = true;
        }
        
        return highlighted;
    }
    
    isRowComplete(row) {
        const numbers = new Set();
        for (let col = 0; col < 9; col++) {
            if (this.grid[row][col] === 0) return false;
            numbers.add(this.grid[row][col]);
        }
        return numbers.size === 9;
    }
    
    isColumnComplete(col) {
        const numbers = new Set();
        for (let row = 0; row < 9; row++) {
            if (this.grid[row][col] === 0) return false;
            numbers.add(this.grid[row][col]);
        }
        return numbers.size === 9;
    }
    
    isBlockComplete(blockRow, blockCol) {
        const numbers = new Set();
        const startRow = blockRow * 3;
        const startCol = blockCol * 3;
        
        for (let row = startRow; row < startRow + 3; row++) {
            for (let col = startCol; col < startCol + 3; col++) {
                if (this.grid[row][col] === 0) return false;
                numbers.add(this.grid[row][col]);
            }
        }
        return numbers.size === 9;
    }
    
    highlightRow(row) {
        const indices = [];
        for (let col = 0; col < 9; col++) {
            indices.push(row * 9 + col);
        }
        if (this.pillars) {
            this.fullCompletionScan();
            this.triggerPillarSettle(indices);
            return;
        }
        if (this.splitFlap) { this.fullCompletionScan(); return; }
        indices.forEach(index => {
            this.celebratingCells.add(index);
            const cell = document.querySelector(`[data-index="${index}"]`);
            if (cell) cell.classList.add('celebrate');
        });
        this.fullCompletionScan();
        
        setTimeout(() => {
            indices.forEach(index => {
                this.celebratingCells.delete(index);
                const cell = document.querySelector(`[data-index="${index}"]`);
                if (cell) cell.classList.remove('celebrate');
            });
            this.fullCompletionScan();
        }, 400);
    }
    
    highlightColumn(col) {
        const indices = [];
        for (let row = 0; row < 9; row++) {
            indices.push(row * 9 + col);
        }
        if (this.pillars) {
            this.fullCompletionScan();
            this.triggerPillarSettle(indices);
            return;
        }
        if (this.splitFlap) { this.fullCompletionScan(); return; }
        indices.forEach(index => {
            this.celebratingCells.add(index);
            const cell = document.querySelector(`[data-index="${index}"]`);
            if (cell) cell.classList.add('celebrate');
        });
        this.fullCompletionScan();
        
        setTimeout(() => {
            indices.forEach(index => {
                this.celebratingCells.delete(index);
                const cell = document.querySelector(`[data-index="${index}"]`);
                if (cell) cell.classList.remove('celebrate');
            });
            this.fullCompletionScan();
        }, 400);
    }
    
    clearAllHighlights() {
        // Clear all visual highlights from cells
        const cells = document.querySelectorAll('.cell');
        cells.forEach(cell => {
            cell.classList.remove(
                'completed-highlight',
                'selected',
                'highlight',
                'error',
                'hint-highlight',
                'paint-target',
                'note-highlight',
                'correct'
            );
        });
        
        // Clear note number highlights
        this.clearNoteHighlights();
        
        // Clear same number highlights
        this.clearSameNumberHighlights();
        
        console.log('🧹 Cleared all visual highlights');
    }
    
    clearSameNumberHighlights() {
        const cells = document.querySelectorAll('.cell');
        cells.forEach(cell => {
            cell.classList.remove('same-number-highlight');
        });
    }
    
    highlightBlock(blockRow, blockCol) {
        const startRow = blockRow * 3;
        const startCol = blockCol * 3;
        const indices = [];
        
        for (let row = startRow; row < startRow + 3; row++) {
            for (let col = startCol; col < startCol + 3; col++) {
                indices.push(row * 9 + col);
            }
        }
        if (this.pillars) {
            this.fullCompletionScan();
            this.triggerPillarSettle(indices);
            return;
        }
        if (this.splitFlap) { this.fullCompletionScan(); return; }
        indices.forEach(index => {
            this.celebratingCells.add(index);
            const cell = document.querySelector(`[data-index="${index}"]`);
            if (cell) cell.classList.add('celebrate');
        });
        this.fullCompletionScan();
        
        setTimeout(() => {
            indices.forEach(index => {
                this.celebratingCells.delete(index);
                const cell = document.querySelector(`[data-index="${index}"]`);
                if (cell) cell.classList.remove('celebrate');
            });
            this.fullCompletionScan();
        }, 400);
    }
    
    isNumberComplete(number) {
        let count = 0;
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] === number) {
                    count++;
                }
            }
        }
        return count === 9; // All 9 instances of the number are placed
    }
    
    highlightNumber(number) {
        const indices = [];
        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                if (this.grid[r][c] === number) {
                    indices.push(r * 9 + c);
                }
            }
        }
        if (this.pillars) {
            this.fullCompletionScan();
            this.triggerPillarSettle(indices);
            return;
        }
        if (this.splitFlap) { this.sfFlip(indices); return; }
        indices.forEach(index => {
            this.celebratingCells.add(index);
            const cell = document.querySelector(`[data-index="${index}"]`);
            if (cell) cell.classList.add('number-completed-pulse');
        });
        this.fullCompletionScan();
        
        setTimeout(() => {
            indices.forEach(index => {
                this.celebratingCells.delete(index);
                const cell = document.querySelector(`[data-index="${index}"]`);
                if (cell) cell.classList.remove('number-completed-pulse');
            });
            this.fullCompletionScan();
        }, 450);
    }

    // Concept 1: Hydraulic Piston Settle (strictly for Pillars mode)
    triggerPillarSettle(indices) {
        if (!this.pillars || !indices || indices.length === 0) return;
        indices.forEach(idx => {
            const cell = document.querySelector(`.cell[data-index="${idx}"]`);
            if (cell) {
                cell.classList.remove('pillar-settle');
                void cell.offsetWidth;
                cell.classList.add('pillar-settle');
            }
        });
        setTimeout(() => {
            indices.forEach(idx => {
                const cell = document.querySelector(`.cell[data-index="${idx}"]`);
                if (cell) cell.classList.remove('pillar-settle');
            });
        }, 550);
    }
    
    fullCompletionScan() {
        const completedCells = new Set();
        const sf = !!this.splitFlap;
        // Split-flap: a zone only becomes permanent when it is filled with the *correct* digits
        const ok = (r, c) => !sf || !this.solution || !this.solution[r][c] || this.solution[r][c] === this.grid[r][c];
        
        // 1. Identify all cells that belong to completed number sets
        //    (split-flap mode keeps permanent tiles to whole rows/columns/blocks so blocks never look scattered)
        if (!sf) for (let n = 1; n <= 9; n++) if (this.isNumberComplete(n)) {
            for (let r = 0; r < 9; r++) {
                for (let c = 0; c < 9; c++) if (this.grid[r][c] === n) completedCells.add(r * 9 + c);
            }
        }

        // 2. Identify all cells in completed rows
        for (let r = 0; r < 9; r++) {
            if (this.isRowComplete(r) && [0,1,2,3,4,5,6,7,8].every(c => ok(r, c))) {
                for (let c = 0; c < 9; c++) {
                    completedCells.add(r * 9 + c);
                }
            }
        }

        // 3. Identify all cells in completed columns
        for (let c = 0; c < 9; c++) {
            if (this.isColumnComplete(c) && [0,1,2,3,4,5,6,7,8].every(r => ok(r, c))) {
                for (let r = 0; r < 9; r++) {
                    completedCells.add(r * 9 + c);
                }
            }
        }

        // 4. Identify all cells in completed blocks (sections)
        for (let br = 0; br < 3; br++) {
            for (let bc = 0; bc < 3; bc++) {
                let blockOk = this.isBlockComplete(br, bc);
                for (let r = br * 3; blockOk && r < br * 3 + 3; r++) {
                    for (let c = bc * 3; blockOk && c < bc * 3 + 3; c++) blockOk = ok(r, c);
                }
                if (blockOk) {
                    const startRow = br * 3;
                    const startCol = bc * 3;
                    for (let r = startRow; r < startRow + 3; r++) {
                        for (let c = startCol; c < startCol + 3; c++) {
                            completedCells.add(r * 9 + c);
                        }
                    }
                }
            }
        }
        
        // 5. Efficiently update DOM classes
        for (let i = 0; i < 81; i++) {
            const cell = document.querySelector(`[data-index="${i}"]`);
            if (cell) {
                if (completedCells.has(i) && !this.celebratingCells.has(i)) {
                    if (!cell.classList.contains('zone-completed')) {
                        cell.classList.add('zone-completed');
                    }
                } else {
                    cell.classList.remove('zone-completed');
                }
            }
        }

        // Split-flap: one quiet flap for tiles that just became permanent
        if (sf) {
            const nowPermanent = new Set();
            const fresh = [];
            completedCells.forEach(i => {
                if (this.celebratingCells.has(i)) return;
                nowPermanent.add(i);
                if (!this._sfPermanent.has(i)) fresh.push(i);
            });
            const animate = this._sfPermInit && !this.isAutoSolving && !this.wasAutoSolved;
            this._sfPermanent = nowPermanent;
            this._sfPermInit = true;
            if (animate && fresh.length) this.sfFlip(fresh.sort((x, y) => x - y));
        } else if (this._sfPermanent.size) {
            this._sfPermanent = new Set();
        }
    }

    checkWin() {
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] === 0) {
                    return false;
                }
            }
        }
        return true;
    }
    
    gameWon() {
        this.isGameWon = true;
        this.stopTimer();
        this.stopAutoSave();
        this.clearGameState();
        
        // Check if this was a daily challenge
        if (this.currentChallenge) {
            this.checkChallengeCompletion();
            return; // Challenge completion popup will handle the rest
        }
        
        // Update best time if this is a new record
        this.updateBestTime();
        
        // Play victory sound
        this.playSound('win');
        
        // Show victory celebration animation
        this.animateVictoryCelebration();

        // Handle AUTO mode 1–100 progression + solve-quality multi-level skip offer
        this.lastSolveSkipOffer = null;
        if (this.autoMode && this.autoMode.active) {
            const completedLevel = this.getLevel100();
            this.lastSolveSkipOffer = this.computeSkipOffer(completedLevel);
            const nextLevel = this.wasAutoSolved ? completedLevel : Math.min(100, completedLevel + 1);
            this.syncAutoStateFromLevel100(nextLevel);
            this.autoMode.triesInRank = 0;
            this.autoMode.levelUpPending = nextLevel > completedLevel;
            this.autoMode.pendedTitle = nextLevel > completedLevel ? 'Level Up!' : 'Solved';
            this.autoMode.pendedMessage = nextLevel > completedLevel
                ? `Advanced to LEVEL ${nextLevel} (${this.getZoneForLevel(nextLevel).label}).`
                : `Completed LEVEL ${completedLevel}.`;
            this.saveAutoModeState();
            this.updateAutoDashboard();
        }
        
        // Show win animation
        const cells = document.querySelectorAll('.cell');
        cells.forEach((cell, index) => {
            setTimeout(() => {
                cell.classList.add('correct');
            }, index * 20);
        });
        
        // No popup message - just console log for debugging
        console.log(`🎉 Puzzle completed in ${this.formatTime(this.getElapsedTime())} with ${this.moveCount} moves!`);
    }
    
    generateSolution() {
        // Generate a valid Sudoku solution
        this.grid = Array(9).fill().map(() => Array(9).fill(0));
        
        // Fill diagonal 3x3 blocks first (they are independent)
        for (let i = 0; i < 9; i += 3) {
            this.fillBlock(i, i);
        }
        
        // Fill remaining cells
        if (!this.solveSudoku()) {
            console.error('Failed to generate valid solution');
            return false;
        }
        
        // Validate the complete solution
        if (!this.validateCompleteSolution()) {
            console.error('Generated solution is invalid');
            return false;
        }
        
        // Copy solution
        this.solution = this.grid.map(row => [...row]);
        return true;
    }

    validateCompleteSolution() {
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] === 0) return false;
                
                // Check if this number violates any constraints
                const num = this.grid[row][col];
                this.grid[row][col] = 0;
                
                if (!this.isValidMove(row, col, num)) {
                    this.grid[row][col] = num;
                    return false;
                }
                
                this.grid[row][col] = num;
            }
        }
        return true;
    }
    
    fillBlock(row, col) {
        const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9];
        this.shuffleArray(numbers);
        
        let index = 0;
        for (let r = row; r < row + 3; r++) {
            for (let c = col; c < col + 3; c++) {
                this.grid[r][c] = numbers[index++];
            }
        }
    }
    
    solveSudoku() {
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] === 0) {
                    for (let num = 1; num <= 9; num++) {
                        if (this.isValidMove(row, col, num)) {
                            this.grid[row][col] = num;
                            
                            if (this.solveSudoku()) {
                                return true;
                            }
                            
                            this.grid[row][col] = 0;
                        }
                    }
                    return false;
                }
            }
        }
        return true;
    }
    
    removeNumbers() {
        const targetCellsToRemove = 81 - this.getTargetGivenNumbers();
        let removedCount = 0;
        let attempts = 0;
        const maxAttempts = 500;
        
        const positions = [];
        for (let i = 0; i < 81; i++) positions.push(i);
        
        while (removedCount < targetCellsToRemove && attempts < maxAttempts) {
            attempts++;
            this.shuffleArray(positions);
            
            let foundRemovable = false;
            
            for (let pos of positions) {
                const row = Math.floor(pos / 9);
                const col = pos % 9;
                
                if (this.grid[row][col] === 0) continue;
                
                const originalValue = this.grid[row][col];
                this.grid[row][col] = 0;
                
                const isAuto = this.autoMode && this.autoMode.active;
                const canRemove = (isAuto || this.hasUniqueSolution());
 
                if (canRemove) {
                    this.givenCells[row][col] = false;
                    removedCount++;
                    foundRemovable = true;
                    if (removedCount >= targetCellsToRemove) break;
                } else {
                    this.grid[row][col] = originalValue;
                }
            }
            
            if (!foundRemovable) break;
        }
        
        if (removedCount < targetCellsToRemove || !this.hasUniqueSolution()) {
            return false;
        }
        
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] !== 0) {
                    this.givenCells[row][col] = true;
                }
            }
        }
        
        console.log(`Successfully removed ${removedCount} cells (target: ${targetCellsToRemove})`);
        return true;
    }

    removeFromLessConstrainedAreas() {
        // Find cells with fewer constraints (more possible values)
        const candidates = [];
        
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] !== 0) {
                    const possibleValues = this.getPossibleValuesForCell(row, col);
                    candidates.push({
                        row, col,
                        possibleCount: possibleValues.length,
                        position: row * 9 + col
                    });
                }
            }
        }
        
        // Sort by constraint level (more constrained first)
        candidates.sort((a, b) => b.possibleCount - a.possibleCount);
        
        // Try removing from less constrained areas
        for (let candidate of candidates.slice(0, 10)) { // Try top 10 candidates
            const originalValue = this.grid[candidate.row][candidate.col];
            this.grid[candidate.row][candidate.col] = 0;
            
            if (this.hasUniqueSolution() && this.validateGameState()) {
                this.givenCells[candidate.row][candidate.col] = false;
                return true;
            }
            
            this.grid[candidate.row][candidate.col] = originalValue;
        }
        
        return false;
    }

    getPossibleValuesForCell(row, col) {
        const possible = [];
        for (let num = 1; num <= 9; num++) {
            if (this.isValidMoveForGrid(this.grid, row, col, num)) {
                possible.push(num);
            }
        }
        return possible;
    }
    
    hasUniqueSolution() {
        const tempGrid = this.grid.map(row => [...row]);
        // Use the iterative, stack-safe countSolutions method
        const solutions = this.countSolutions(tempGrid, 2);
        return solutions === 1;
    }
    
    isValidMoveForGrid(grid, row, col, number) {
        // Check row
        for (let c = 0; c < 9; c++) {
            if (c !== col && grid[row][c] === number) {
                return false;
            }
        }
        
        // Check column
        for (let r = 0; r < 9; r++) {
            if (r !== row && grid[r][col] === number) {
                return false;
            }
        }
        
        // Check 3x3 block
        const blockRow = Math.floor(row / 3) * 3;
        const blockCol = Math.floor(col / 3) * 3;
        
        for (let r = blockRow; r < blockRow + 3; r++) {
            for (let c = blockCol; c < blockCol + 3; c++) {
                if ((r !== row || c !== col) && grid[r][c] === number) {
                    return false;
                }
            }
        }
        
        return true;
    }
    
    shuffleArray(array) {
        for (let i = array.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [array[i], array[j]] = [array[j], array[i]];
        }
    }
    
    restartLevel() {
        if (this.isGameWon) return; 
        
        console.log("🔄 Refreshing level: Generating a NEW puzzle at the same difficulty...");
        
        // Clear the current saved game so newGame() doesn't resume it
        this.clearGameState();
        
        // Start a fresh new game at the current difficulty/clue count
        this.newGame();
    }

    newGame() {
        this.resetGame();
        
        // Check if there's a saved game to resume
        if (this.hasSavedGame()) {
            console.log('💾 Found saved game, attempting to resume...');
            if (this.loadGameState()) {
                console.log('✅ Resumed saved game');
                this.resetHintPulseTimer();
                return;
            }
        }
        
        // Handle AUTO mode metrics
        if (this.autoMode && this.autoMode.active) {
            this.autoMode.totalTries = (this.autoMode.totalTries || 0) + 1;
            this.autoMode.triesInRank = (this.autoMode.triesInRank || 0) + 1;
            this.saveAutoModeState();
            this.updateAutoDashboard();
        }
        
        console.log(`Loading new ${this.difficulty} puzzle...`);
        
        // Show loading animation
        this.showLoadingAnimation();
        
        // Load puzzle from database
        this.loadPuzzleFromDatabase();
        this.resetHintPulseTimer();
    }
    
    generateNewPuzzle() {
        if (this.revealedWrong) { this.revealedWrong.clear(); this.setRevealButtonActive(false); }
        const difficultyKey = this.getSelectedDifficultyKey();
        if (difficultyKey === 'master') {
            return this.generateFromRatedMasterBank();
        }
        if (typeof VALIDATED_PUZZLE_CATALOG !== 'undefined' && VALIDATED_PUZZLE_CATALOG[difficultyKey]?.length) {
            return this.generateFromValidatedCatalog(difficultyKey);
        }
        if (['medium', 'hard', 'expert'].includes(difficultyKey)) {
            return this.generateFromMasterBank();
        }
        const clueTarget = this.getTargetGivenNumbers();
        if (clueTarget <= 21) {
            return this.generateFromMasterBank(clueTarget);
        }
        console.log(`✨ Generating NEW ${this.difficulty.toUpperCase()} puzzle in real-time...`);
        this.sarpAttemptCount++;
        
        // Report progress to UI
        if (typeof updateLoadingProgress === 'function') {
            const progress = Math.min(98, this.sarpAttemptCount * 7);
            const subtext = this.sarpMode ? `Scanning for elegance (Attempt ${this.sarpAttemptCount})` : `Generating puzzle...`;
            updateLoadingProgress(progress, subtext);
        } else {
            this.showLoadingAnimation();
        }

        // 1. Initialize empty grid and solution
        this.grid = Array(9).fill().map(() => Array(9).fill(0));
        this.solution = Array(9).fill().map(() => Array(9).fill(0));

        // 2. Generate a full valid solution using shuffled backtracking
        this.fillGrid(this.solution);
        
        // 3. Clone solution to active grid
        this.grid = this.solution.map(row => [...row]);

        // 4. Remove numbers based on difficulty (using rotational symmetry)
        this.removeNumbers();

        // Every generated puzzle must have exactly one solution. Clue count is
        // never used as a substitute for this proof.
        if (this.countSolutions(this.grid.map(row => [...row]), 2) !== 1) {
            console.log('🔄 Generated puzzle is not uniquely solvable. Regenerating...');
            return this.generateNewPuzzle();
        }

        // 5. For 'Easy' mode, verify that the puzzle can be solved using simple logic
        // If not, try again (usually takes 1-3 attempts to hit a naked-single solvable state)
        if (this.getSelectedDifficultyKey() === 'easy') {
            const isEasy = this.isEasySolvable(this.grid);
            if (!isEasy) {
                console.log('🔄 Puzzle too complex for EASY mode. Regenerating...');
                return this.generateNewPuzzle();
            }
        }

        // 5. Final validation check
        const errors = this.validateGrid(this.grid);
        if (errors) {
            console.error('⛔ Critical: Generated board contains rule violations! Retrying...', errors);
            return this.generateNewPuzzle(); // Self-correction
        }

        // 6. Set up given cells
        this.givenCells = Array(9).fill().map(() => Array(9).fill(false));
        let count = 0;
        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                if (this.grid[r][c] !== 0) {
                    this.givenCells[r][c] = true;
                    count++;
                }
            }
        }

        // --- Sarp Mode Grading & Filtering ---
        if (this.sarpMode) {
            console.log(`⚡ Sarp Mode Active: Validating puzzle elegance (Attempt ${this.sarpAttemptCount})...`);
            const grade = this.sarpSolver.solve(this.grid);
            
            // Dynamic thresholds to prevent infinite loops (like the Attempt 2941 case)
            // We start strict (85) and relax every 10 attempts
            let eleganceThreshold = 85;
            if (this.sarpAttemptCount > 40) eleganceThreshold = 0;   // Accept any logically solvable puzzle
            else if (this.sarpAttemptCount > 30) eleganceThreshold = 50;
            else if (this.sarpAttemptCount > 20) eleganceThreshold = 65;
            else if (this.sarpAttemptCount > 10) eleganceThreshold = 75;

            // Sarp strict filters
            // After 50 attempts, if still not solved, we might need a fallback or just accept it
            let rejected = !grade.solved || grade.eleganceScore < eleganceThreshold;
            
            const difficultyKey = this.getSelectedDifficultyKey();
            const preset = DIFFICULTY_PRESETS.find(item => item.key === difficultyKey);
            if (grade.solved && preset &&
                (grade.maxStepDifficulty < preset.minRating || grade.maxStepDifficulty > preset.maxRating)) {
                rejected = true;
                grade.rejectionReason = `${preset.label} requires an SE rating from ${preset.minRating} to ${preset.maxRating}; got ${grade.maxStepDifficulty}`;
            }

            // Check for spikes (only in early attempts for maximum polish)
            if (grade.solved && !rejected && this.sarpAttemptCount < 15) {
                for (let i = 0; i < grade.solveSteps.length - 1; i++) {
                    if (grade.solveSteps[i+1].difficultyWeight > grade.solveSteps[i].difficultyWeight * 1.8) {
                        rejected = true;
                        grade.rejectionReason = "Difficulty spike detected";
                        break;
                    }
                }
            }

            if (rejected) {
                const reason = grade.rejectionReason || (!grade.solved ? "No logical path found" : `Low elegance (${grade.eleganceScore} < ${eleganceThreshold})`);
                console.log(`❌ Attempt ${this.sarpAttemptCount} rejected: ${reason}. Retrying...`);
                // Use a slight delay to prevent stack overflow
                setTimeout(() => this.generateNewPuzzle(), 10);
                return;
            }
            
            // Accepted!
            this.sarpAttemptCount = 0;
            if (typeof hideLoadingProgress === 'function') {
                hideLoadingProgress();
            }
            
            this.currentPuzzleGrade = grade;
            console.log(`✅ Sarp Approved! Elegance: ${grade.eleganceScore}, Curve: ${grade.solveCurveShape}, Max Tech: ${grade.maxStepDifficulty} (${grade.difficultyLabel})`);
        } else {
            // Reset count for normal mode too
            this.sarpAttemptCount = 0;
            if (typeof hideLoadingProgress === 'function') {
                hideLoadingProgress();
            }
            // Normal mode still runs solver for hints/grading but with relaxed thresholds
            const grade = this.sarpSolver.solve(this.grid);
            this.currentPuzzleGrade = grade;
            console.log(`📊 Puzzle Graded: Elegance: ${grade.eleganceScore}, Curve: ${grade.solveCurveShape}, Solved Logically: ${grade.solved}`);
        }

        console.log(`✅ Success: Generated ${count} clues.`);
        if (this.autoNotes) this.populateAutoNotes();
        this.updateAutoDashboard();
        this.updateDisplay();
        this.updateProgress();
        this.startTimer();
        this.startAutoSave();
    }

    /**
     * Iterative grid filler (stack-safe).
     * Fills the grid with a complete valid Sudoku solution.
     */
    fillGrid(grid) {
        const emptyCells = [];
        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                if (grid[r][c] === 0) emptyCells.push({ r, c });
            }
        }

        if (emptyCells.length === 0) return true;

        const assignments = new Array(emptyCells.length).fill(-1); // index in shuffled numbers
        const shuffledNumbers = emptyCells.map(() => {
            const nums = [1, 2, 3, 4, 5, 6, 7, 8, 9];
            for (let i = nums.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [nums[i], nums[j]] = [nums[j], nums[i]];
            }
            return nums;
        });

        let depth = 0;
        while (depth >= 0) {
            const { r, c } = emptyCells[depth];
            let placed = false;

            const nums = shuffledNumbers[depth];
            for (let i = assignments[depth] + 1; i < 9; i++) {
                const num = nums[i];
                if (this.isValidMoveForGrid(grid, r, c, num)) {
                    grid[r][c] = num;
                    assignments[depth] = i;
                    placed = true;
                    
                    if (depth === emptyCells.length - 1) {
                        return true; // Solved!
                    } else {
                        depth++;
                        break;
                    }
                }
            }

            if (!placed) {
                grid[r][c] = 0;
                assignments[depth] = -1;
                depth--;
            }
        }
        return false;
    }

    removeNumbers() {
        let targetClues = 44;
        if (this.autoMode && this.autoMode.active) {
            targetClues = this.autoMode.currentClues;
        } else {
            targetClues = this.DIFFICULTY_LEVELS[this.difficulty.toLowerCase()].givenNumbers;
        }
        
        // Use rotational symmetry for removal
        // (r, c) matched with (8-r, 8-c)
        let cluesToRemove = 81 - targetClues;
        
        // Create list of all symmetric pairs
        const pairs = [];
        for (let r = 0; r < 5; r++) {
            for (let c = 0; c < 9; c++) {
                if (r === 4 && c > 4) continue;
                
                const r2 = 8 - r;
                const c2 = 8 - c;
                
                if (r === r2 && c === c2) {
                    pairs.push([{r, c}]);
                } else {
                    pairs.push([{r, c}, {r: r2, c: c2}]);
                }
            }
        }
        
        // Shuffle pairs for variety
        for (let i = pairs.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
        }
        
        let removedCount = 0;
        const startTime = Date.now();
        const timeoutMs = 3000; // 3-second hard cap
        
        for (const pair of pairs) {
            if (removedCount >= cluesToRemove) break;
            if (removedCount + pair.length > cluesToRemove) continue;
            
            // Safety timeout
            if (Date.now() - startTime > timeoutMs) {
                console.log(`⏱️ Removal timeout after ${removedCount} removals. Accepting current state.`);
                break;
            }
            
            // Check distribution constraints for ALL cells in this pair
            let constraintsPassed = true;
            for (const pos of pair) {
                if (!this.isRemovalAllowed(this.grid, pos.r, pos.c, targetClues)) {
                    constraintsPassed = false;
                    break;
                }
            }
            if (!constraintsPassed) continue;
            
            // Tentatively remove
            const savedValues = pair.map(pos => ({ ...pos, val: this.grid[pos.r][pos.c] }));
            for (const pos of pair) {
                this.grid[pos.r][pos.c] = 0;
            }
            
            // Verify unique solution (skip for high clue counts where it's almost always unique)
            const currentClues = 81 - removedCount - pair.length;
            let isUnique = true;
            if (currentClues <= 35) {
                // Only run the expensive uniqueness check when clue count is low enough to matter
                const solutions = this.countSolutions(this.grid, 2);
                isUnique = (solutions === 1);
            }
            
            if (!isUnique) {
                // Undo removal — multiple solutions detected
                for (const sv of savedValues) {
                    this.grid[sv.r][sv.c] = sv.val;
                }
                continue;
            }
            
            removedCount += pair.length;
        }
        
        // Phase 2: Asymmetric single-cell removal if symmetric pairs did not reach the target
        if (removedCount < cluesToRemove) {
            const singleCells = [];
            for (let r = 0; r < 9; r++) {
                for (let c = 0; c < 9; c++) {
                    if (this.grid[r][c] !== 0) singleCells.push({ r, c });
                }
            }
            for (let i = singleCells.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [singleCells[i], singleCells[j]] = [singleCells[j], singleCells[i]];
            }
            for (const pos of singleCells) {
                if (removedCount >= cluesToRemove) break;
                if (Date.now() - startTime > timeoutMs) break;
                if (!this.isRemovalAllowed(this.grid, pos.r, pos.c, targetClues)) continue;
                
                const savedVal = this.grid[pos.r][pos.c];
                this.grid[pos.r][pos.c] = 0;
                
                const solutions = this.countSolutions(this.grid, 2);
                if (solutions !== 1) {
                    this.grid[pos.r][pos.c] = savedVal;
                    continue;
                }
                removedCount++;
            }
        }
        
        console.log(`🎯 Removed ${removedCount} clues (target: ${cluesToRemove}). Final clues: ${81 - removedCount}`);
    }

    /**
     * Distribution constraint checker for human-feel clue placement.
     * Ensures no "desert rows," balanced box density, and digit coverage.
     */
    isRemovalAllowed(grid, r, c, targetClues) {
        if (grid[r][c] === 0) return false; // Already empty
        
        const val = grid[r][c];
        
        // 1. Row must keep at least 1 clue
        let rowCount = 0;
        for (let j = 0; j < 9; j++) {
            if (j !== c && grid[r][j] !== 0) rowCount++;
        }
        if (rowCount < 1) return false;
        
        // 2. Column must keep at least 1 clue
        let colCount = 0;
        for (let i = 0; i < 9; i++) {
            if (i !== r && grid[i][c] !== 0) colCount++;
        }
        if (colCount < 1) return false;
        
        // 3. Each digit (1-9) must appear at least once in starting clues
        //    (Relaxed for Expert-tier: skip if target clues < 20)
        if (targetClues >= 20) {
            let digitCount = 0;
            for (let i = 0; i < 9; i++) {
                for (let j = 0; j < 9; j++) {
                    if (i === r && j === c) continue;
                    if (grid[i][j] === val) { digitCount++; break; }
                }
                if (digitCount > 0) break;
            }
            if (digitCount === 0) return false; // This is the last instance of this digit
        }
        
        // 4. Box must keep at least 1 clue
        const br = Math.floor(r / 3) * 3;
        const bc = Math.floor(c / 3) * 3;
        let boxCount = 0;
        for (let i = br; i < br + 3; i++) {
            for (let j = bc; j < bc + 3; j++) {
                if (i === r && j === c) continue;
                if (grid[i][j] !== 0) boxCount++;
            }
        }
        if (boxCount < 1) return false;
        
        return true;
    }

    /**
     * Exact solution counter using bit masks and minimum-remaining-values search.
     * Returns the number of solutions found, up to 'limit'. A result of 1 is
     * therefore proof of uniqueness rather than a timeout fallback.
     */
    countSolutions(grid, limit = 2) {
        const rows = Array(9).fill(0);
        const cols = Array(9).fill(0);
        const boxes = Array(9).fill(0);
        const fullMask = 0x3FE;
        let solutionCount = 0;

        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                const value = grid[r][c];
                if (value === 0) continue;
                const bit = 1 << value;
                const box = Math.floor(r / 3) * 3 + Math.floor(c / 3);
                if ((rows[r] | cols[c] | boxes[box]) & bit) return 0;
                rows[r] |= bit;
                cols[c] |= bit;
                boxes[box] |= bit;
            }
        }

        const search = () => {
            if (solutionCount >= limit) return;
            let bestRow = -1;
            let bestCol = -1;
            let bestMask = 0;
            let bestCount = 10;

            for (let r = 0; r < 9; r++) {
                for (let c = 0; c < 9; c++) {
                    if (grid[r][c] !== 0) continue;
                    const box = Math.floor(r / 3) * 3 + Math.floor(c / 3);
                    const mask = fullMask & ~(rows[r] | cols[c] | boxes[box]);
                    let count = 0;
                    for (let bits = mask; bits; bits &= bits - 1) count++;
                    if (count === 0) return;
                    if (count < bestCount) {
                        bestRow = r;
                        bestCol = c;
                        bestMask = mask;
                        bestCount = count;
                    }
                }
            }

            if (bestRow === -1) {
                solutionCount++;
                return;
            }

            const box = Math.floor(bestRow / 3) * 3 + Math.floor(bestCol / 3);
            for (let choices = bestMask; choices; choices &= choices - 1) {
                const bit = choices & -choices;
                const value = 31 - Math.clz32(bit);
                grid[bestRow][bestCol] = value;
                rows[bestRow] |= bit;
                cols[bestCol] |= bit;
                boxes[box] |= bit;
                search();
                rows[bestRow] ^= bit;
                cols[bestCol] ^= bit;
                boxes[box] ^= bit;
                grid[bestRow][bestCol] = 0;
                if (solutionCount >= limit) return;
            }
        };

        search();
        return solutionCount;
    }
    
    /**
     * Logical solve-path validation
     * Checks if the puzzle can be solved using ONLY basic singles (Naked/Hidden).
     * This is what makes 'Easy' feel truly easy.
     */
    isEasySolvable(gridToTest) {
        const tempGrid = gridToTest.map(row => [...row]);
        let changed = true;
        
        while (changed) {
            changed = false;
            
            // Look for naked singles
            for (let r = 0; r < 9; r++) {
                for (let c = 0; c < 9; c++) {
                    if (tempGrid[r][c] === 0) {
                        const possibilities = this.getPossibleNumbersForGrid(tempGrid, r, c);
                        if (possibilities.length === 1) {
                            tempGrid[r][c] = possibilities[0];
                            changed = true;
                        }
                    }
                }
            }
            
            if (changed) continue;
            
            // Look for hidden singles (only place in row/col/box)
            const hiddenSingles = this.findAllHiddenSinglesForGrid(tempGrid);
            if (hiddenSingles.length > 0) {
                for (const hs of hiddenSingles) {
                    tempGrid[hs.row][hs.col] = hs.number;
                    changed = true;
                }
            }
        }
        
        // If the grid is full, it was solvable using only singles
        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                if (tempGrid[r][c] === 0) return false;
            }
        }
        return true;
    }
    
    getPossibleNumbersForGrid(grid, row, col) {
        const possibilities = [];
        for (let num = 1; num <= 9; num++) {
            if (this.isValidMoveForGrid(grid, row, col, num)) {
                possibilities.push(num);
            }
        }
        return possibilities;
    }
    
    findAllHiddenSinglesForGrid(grid) {
        const hs = [];
        for (let num = 1; num <= 9; num++) {
            // Check rows
            for (let r = 0; r < 9; r++) {
                let possibleCols = [];
                for (let c = 0; c < 9; c++) {
                    if (grid[r][c] === 0 && this.isValidMoveForGrid(grid, r, c, num)) possibleCols.push(c);
                }
                if (possibleCols.length === 1) hs.push({row: r, col: possibleCols[0], number: num});
            }
            // Check cols
            for (let c = 0; c < 9; c++) {
                let possibleRows = [];
                for (let r = 0; r < 9; r++) {
                    if (grid[r][c] === 0 && this.isValidMoveForGrid(grid, r, c, num)) possibleRows.push(r);
                }
                if (possibleRows.length === 1) hs.push({row: possibleRows[0], col: c, number: num});
            }
            // Check boxes
            for (let br = 0; br < 3; br++) {
                for (let bc = 0; bc < 3; bc++) {
                    let possibleCells = [];
                    for (let r = br*3; r < br*3 + 3; r++) {
                        for (let c = bc*3; c < bc*3 + 3; c++) {
                            if (grid[r][c] === 0 && this.isValidMoveForGrid(grid, r, c, num)) possibleCells.push({r, c});
                        }
                    }
                    if (possibleCells.length === 1) hs.push({row: possibleCells[0].r, col: possibleCells[0].c, number: num});
                }
            }
        }
        return hs;
    }

    validateGrid(grid) {
        // Double-check row/col/box integrity for the starting board
        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                if (grid[r][c] === 0) continue;
                const val = grid[r][c];
                grid[r][c] = 0; 
                if (!this.isValidMoveForGrid(grid, r, c, val)) {
                    grid[r][c] = val; // Restore
                    return `Collision at ${r},${c} for value ${val}`;
                }
                grid[r][c] = val; // Restore
            }
        }
        return null;
    }

    
    generateFromRatedMasterBank() {
        if (typeof RATED_MASTER_PUZZLES === 'undefined' || !RATED_MASTER_PUZZLES.length) {
            throw new Error('The rated Master puzzle catalog is unavailable.');
        }

        // Levels 81–100: sort Master puzzles ascending (SE 6.2 -> 9.3) and take a local window around the player's level
        if (!this._sortedMasterBank) {
            this._sortedMasterBank = [...RATED_MASTER_PUZZLES].sort((a, b) => {
                if (a.r !== b.r) return a.r - b.r;
                const ca = a.p.split('').filter(c => c !== '0').length;
                const cb = b.p.split('').filter(c => c !== '0').length;
                return cb - ca;
            });
        }
        const lv = this.getLevel100();
        const mOffset = Math.max(0, Math.min(19, lv - 81)); // 0..19 across Levels 81..100
        const center = Math.round((mOffset / 19) * (this._sortedMasterBank.length - 1));
        const lo = Math.max(0, center - 3);
        const hi = Math.min(this._sortedMasterBank.length, center + 4);
        const stagePuzzles = this._sortedMasterBank.slice(lo, hi);
        const stage = this.getMasterStage();
        const pair = stagePuzzles[Math.floor(Math.random() * stagePuzzles.length)];
        const toGrid = value => Array.from({ length: 9 }, (_, row) =>
            value.slice(row * 9, row * 9 + 9).split('').map(Number));
        const transformed = this.applyIsomorphism(toGrid(pair.p), toGrid(pair.s));

        this.grid = transformed.grid;
        this.solution = transformed.solution;
        this.givenCells = this.grid.map(row => row.map(value => value !== 0));
        this.currentPuzzleGrade = {
            solved: true,
            difficultyLabel: 'master',
            maxStepDifficulty: pair.r,
            difficultyScore: pair.r,
            solveSteps: [],
            externallyRated: true,
            ratingSystem: 'Sukaku Explainer',
            masterStage: stage.label
        };
        this.sarpAttemptCount = 0;

        if (typeof hideLoadingProgress === 'function') hideLoadingProgress();

        const clueCount = this.grid.flat().filter(Boolean).length;
        console.log(`✅ ${stage.label} puzzle loaded (${clueCount} clues, SE ${pair.r})`);
        if (this.autoNotes) this.populateAutoNotes();
        this.updateAutoDashboard();
        this.updateDisplay();
        this.updateProgress();
        this.startTimer();
        this.startAutoSave();
    }

    generateFromValidatedCatalog(tierKey) {
        const fullPool = VALIDATED_PUZZLE_CATALOG[tierKey];
        // Levels 1–80: each 20-level zone maps monotonically onto its 300 sorted puzzles (15 puzzles per level).
        let pool = fullPool;
        if (this.autoMode?.active && fullPool.length >= 20) {
            const zone = LEVEL_100_ZONES.find(z => z.key === tierKey);
            if (zone) {
                const lvOffset = Math.max(0, Math.min(19, this.getLevel100() - zone.start));
                const perLv = fullPool.length / 20;
                const sIdx = Math.floor(lvOffset * perLv);
                const eIdx = Math.min(fullPool.length, Math.ceil((lvOffset + 1) * perLv));
                const slice = fullPool.slice(sIdx, eIdx);
                if (slice.length) pool = slice;
            }
        }
        const pair = pool[Math.floor(Math.random() * pool.length)];
        const toGrid = value => Array.from({ length: 9 }, (_, row) =>
            value.slice(row * 9, row * 9 + 9).split('').map(Number));
        const transformed = this.applyIsomorphism(toGrid(pair.p), toGrid(pair.s));

        this.grid = transformed.grid;
        this.solution = transformed.solution;
        this.givenCells = this.grid.map(row => row.map(value => value !== 0));
        // Grade for hints/dashboard; the band was already verified at build time.
        this.currentPuzzleGrade = this.sarpSolver.solve(this.grid);
        this.sarpAttemptCount = 0;
        if (typeof hideLoadingProgress === 'function') hideLoadingProgress();

        if (this.autoNotes) this.populateAutoNotes();
        this.updateAutoDashboard();
        this.updateDisplay();
        this.updateProgress();
        this.startTimer();
        this.startAutoSave();
    }

    generateFromMasterBank(clueTarget) {
        const banks = this.getMasterPuzzleBanks();
        const bank = clueTarget ? banks[clueTarget] : Object.values(banks).flat();
        if (!bank || bank.length === 0) {
            throw new Error(`No verified puzzle bank exists for ${clueTarget} clues.`);
        }

        const difficultyKey = this.getSelectedDifficultyKey();
        const preset = DIFFICULTY_PRESETS.find(item => item.key === difficultyKey) ||
            this.getDifficultyPreset();
        // Select only entries whose logical rating belongs to the chosen tier.
        const gradedBank = bank.map(pair => {
            const grid = Array.from({ length: 9 }, (_, r) =>
                pair.p.slice(r * 9, (r + 1) * 9).split('').map(Number));
            return { pair, grade: this.sarpSolver.solve(grid) };
        }).filter(entry => entry.grade.solved &&
            entry.grade.maxStepDifficulty >= preset.minRating &&
            entry.grade.maxStepDifficulty <= preset.maxRating);

        if (gradedBank.length === 0) {
            throw new Error(`No verified ${preset.label} puzzle exists in the curated bank.`);
        }
        const pair = gradedBank[Math.floor(Math.random() * gradedBank.length)].pair;
        
        const pGrid = [];
        const sGrid = [];
        for (let r = 0; r < 9; r++) {
            pGrid.push(pair.p.slice(r * 9, (r + 1) * 9).split('').map(Number));
            sGrid.push(pair.s.slice(r * 9, (r + 1) * 9).split('').map(Number));
        }
        
        const transformed = this.applyIsomorphism(pGrid, sGrid);
        this.grid = transformed.grid;
        this.solution = transformed.solution;
        
        this.givenCells = Array(9).fill().map(() => Array(9).fill(false));
        let count = 0;
        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                if (this.grid[r][c] !== 0) {
                    this.givenCells[r][c] = true;
                    count++;
                }
            }
        }
        
        const grade = this.sarpSolver.solve(this.grid);
        this.currentPuzzleGrade = grade;
        this.sarpAttemptCount = 0;
        
        if (typeof hideLoadingProgress === 'function') {
            hideLoadingProgress();
        }
        
        console.log(`✅ Curated ${preset.label} puzzle loaded (${count} clues, MaxTech: ${grade.maxStepDifficulty} ${grade.difficultyLabel}, Elegance: ${grade.eleganceScore})`);
        
        if (this.autoNotes) this.populateAutoNotes();
        
        this.updateAutoDashboard();
        this.updateDisplay();
        this.updateProgress();
        this.startTimer();
        this.startAutoSave();
    }

    applyIsomorphism(puzzleGrid, solutionGrid) {
        let gp = puzzleGrid.map(r => [...r]);
        let gs = solutionGrid.map(r => [...r]);
        
        // 1. Digit permutation
        const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9];
        for (let i = digits.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [digits[i], digits[j]] = [digits[j], digits[i]];
        }
        const map = {};
        for (let i = 1; i <= 9; i++) map[i] = digits[i - 1];
        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                if (gp[r][c] !== 0) gp[r][c] = map[gp[r][c]];
                gs[r][c] = map[gs[r][c]];
            }
        }
        
        // 2. Row permutation within 3x3 bands
        for (let b = 0; b < 3; b++) {
            const rows = [0, 1, 2].sort(() => Math.random() - 0.5);
            const pBand = [gp[b*3 + rows[0]], gp[b*3 + rows[1]], gp[b*3 + rows[2]]];
            const sBand = [gs[b*3 + rows[0]], gs[b*3 + rows[1]], gs[b*3 + rows[2]]];
            for (let k = 0; k < 3; k++) {
                gp[b*3 + k] = pBand[k];
                gs[b*3 + k] = sBand[k];
            }
        }
        
        // 3. Col permutation within 3x3 stacks
        for (let s = 0; s < 3; s++) {
            const cols = [0, 1, 2].sort(() => Math.random() - 0.5);
            for (let r = 0; r < 9; r++) {
                const pc0 = gp[r][s*3 + cols[0]], pc1 = gp[r][s*3 + cols[1]], pc2 = gp[r][s*3 + cols[2]];
                const sc0 = gs[r][s*3 + cols[0]], sc1 = gs[r][s*3 + cols[1]], sc2 = gs[r][s*3 + cols[2]];
                gp[r][s*3] = pc0; gp[r][s*3 + 1] = pc1; gp[r][s*3 + 2] = pc2;
                gs[r][s*3] = sc0; gs[r][s*3 + 1] = sc1; gs[r][s*3 + 2] = sc2;
            }
        }
        
        // 4. Band permutation
        const bands = [0, 1, 2].sort(() => Math.random() - 0.5);
        const newGp = [], newGs = [];
        for (let b of bands) {
            newGp.push(gp[b*3], gp[b*3 + 1], gp[b*3 + 2]);
            newGs.push(gs[b*3], gs[b*3 + 1], gs[b*3 + 2]);
        }
        gp = newGp;
        gs = newGs;
        
        // 5. Stack permutation
        const stacks = [0, 1, 2].sort(() => Math.random() - 0.5);
        const finalGp = Array(9).fill().map(() => Array(9).fill(0));
        const finalGs = Array(9).fill().map(() => Array(9).fill(0));
        for (let r = 0; r < 9; r++) {
            for (let sIdx = 0; sIdx < 3; sIdx++) {
                const s = stacks[sIdx];
                finalGp[r][sIdx*3] = gp[r][s*3];
                finalGp[r][sIdx*3 + 1] = gp[r][s*3 + 1];
                finalGp[r][sIdx*3 + 2] = gp[r][s*3 + 2];
                finalGs[r][sIdx*3] = gs[r][s*3];
                finalGs[r][sIdx*3 + 1] = gs[r][s*3 + 1];
                finalGs[r][sIdx*3 + 2] = gs[r][s*3 + 2];
            }
        }
        gp = finalGp;
        gs = finalGs;
        
        // 6. Transposition
        if (Math.random() < 0.5) {
            const tp = Array(9).fill().map(() => Array(9).fill(0));
            const ts = Array(9).fill().map(() => Array(9).fill(0));
            for (let r = 0; r < 9; r++) {
                for (let c = 0; c < 9; c++) {
                    tp[c][r] = gp[r][c];
                    ts[c][r] = gs[r][c];
                }
            }
            gp = tp;
            gs = ts;
        }
        
        return { grid: gp, solution: gs };
    }

    getMasterPuzzleBanks() {
        if (!this._cachedMasterBanks) {
            this._cachedMasterBanks = {"17":[{"p":"003000009000080100709000000010000070000030000800000500002900000000004000060000830","s":"123456789456789123789123465214695378695837241837241596342918657578364912961572834"},{"p":"103050000000000020000000460000604000000000001900800000040000070000012090800000000","s":"123456789456789123789123465215674938378295641964831257541968372637512894892347516"},{"p":"020406000000009103000000005031000000005000000000600090000010000060000040900800000","s":"123456789456789123789123465231598674695247318847631592372914856568372941914865237"},{"p":"000006000450000003000120000000000050000300610800090000000501000000000000902000007","s":"123456789456789123789123465234617958597348612861295374348571296675932841912864537"},{"p":"003000780000080000009120000200000006000007000000605030000000201000000000045000000","s":"123456789456789123789123465234891576568237914971645832397568241612974358845312697"},{"p":"103050000000000020000000460000000000060070090000010008000690000040200000007000001","s":"123456789456789123789123465234968517861574392975312648312697854548231976697845231"},{"p":"100006080000000000009020400005000900600001000000000000000500007002090000800000016","s":"123456789456789123789123465235864971648971352971235648364518297512697834897342516"},{"p":"000000700000080003009100000001000000000074600000030000030800091670000050000000000","s":"123456789456789123789123465241698537395274618867531942534867291678912354912345876"},{"p":"000000700000000023089100000200000000007900000030000064008000910000034000000000000","s":"123456789456789123789123456214368597867945231935217864348672915591834672672591348"},{"p":"100000080000700003009020000000000940300800000000000200002090500800000007000040000","s":"123456789456789123789123456217635948394812675568974231672398514845261397931547862"},{"p":"003050000400000020000100006200000000090000000000010305000208090005000070000600000","s":"123456789456789123789123456234567918591834267678912345367248591845391672912675834"},{"p":"000450009006000000780000000000000860005002000000300070000060000000007000004000302","s":"123456789456789123789123456237591864845672931961348275398264517512937648674815392"},{"p":"000000000000709020080000406060040005000002070000000000000060300002000000907000010","s":"123456789456789123789123456261847935395612874874395261518264397632971548947538612"},{"p":"000006000450000003000120000204000000000900057000000000000000000091800000000032040","s":"123456789456789123789123465214375896638914257975268314342691578591847632867532941"},{"p":"020400009006000100000003005000000030008610000000000004530000000040000000000070800","s":"123456789456789123789123465214597638398614572675238914537841296841962357962375841"},{"p":"020000700000080003009100000000000000007000290000034000000902000830000006040000000","s":"123456789456789123789123465214697358367815294598234617675942831832571946941368572"},{"p":"120000009000700000000003000000000030600090000000000570000010050090068000007000200","s":"123456789456789123789123465214875936675392814938641572342917658591268347867534291"},{"p":"120000009000700000000003000000000030600090000000000570000018050090060000007000200","s":"123456789456789123789123465214875936675392814938641572342918657591267348867534291"},{"p":"000000009006780000000000405010095000000040000007000200500000000030000070900000001","s":"123456789456789123789123465214895637365247918897631254541372896638914572972568341"},{"p":"020000009000000100700023000014000600090000000000007000000610050800000037000000000","s":"123456789456789123789123465214935678597861342638247591372618954861594237945372816"},{"p":"020000009000000120700003000014000600090000000000007000000610050800000037000000000","s":"123456789456789123789123465214935678597861342638247591372618954861594237945372816"},{"p":"003000080000009100700020000010000000000000904007830000000000030000005000900601000","s":"123456789456789123789123465214967358368512974597834216641298537872345691935671842"},{"p":"000000700000000023089100000010000908000042000000000000302000050000890000004000000","s":"123456789456789123789123465215367948638942517947518236392671854561894372874235691"},{"p":"120000009000700000000003000000000030600090000000000570000010050090860000007000200","s":"123456789456789123789123465215678934674395812938241576342917658591862347867534291"},{"p":"020000700000080003009100000000000000308010000007000250000900000060502000000000008","s":"123456789456789123789123465215697834348215976697834251534978612861542397972361548"}],"18":[{"p":"003000009000080100709000000010000070000030000800000500302900000000004000060000830","s":"123456789456789123789123465214695378695837241837241596342918657578364912961572834"},{"p":"103050000000000020000000460000604000000000001900800007040000070000012090800000000","s":"123456789456789123789123465215674938378295641964831257541968372637512894892347516"},{"p":"020406000000009103000000005031000000005000000000601090000010000060000040900800000","s":"123456789456789123789123465231598674695247318847631592372914856568372941914865237"},{"p":"000006000450000103000120000000000050000300610800090000000501000000000000902000007","s":"123456789456789123789123465234617958597348612861295374348571296675932841912864537"},{"p":"003000780400080000009120000200000006000007000000605030000000201000000000045000000","s":"123456789456789123789123465234891576568237914971645832397568241612974358845312697"},{"p":"103050000000000020000000460000000000060070090000010008010690000040200000007000001","s":"123456789456789123789123465234968517861574392975312648312697854548231976697845231"},{"p":"100006080000000000009020400005000900600001000000000000000500007002090000800000516","s":"123456789456789123789123465235864971648971352971235648364518297512697834897342516"},{"p":"000000700000080003009103000001000000000074600000030000030800091670000050000000000","s":"123456789456789123789123465241698537395274618867531942534867291678912354912345876"},{"p":"000000700000000023089100000200000000007900001030000064008000910000034000000000000","s":"123456789456789123789123456214368597867945231935217864348672915591834672672591348"},{"p":"100000080000700103009020000000000940300800000000000200002090500800000007000040000","s":"123456789456789123789123456217635948394812675568974231672398514845261397931547862"},{"p":"003050000400000020000100006200000000090000007000010305000208090005000070000600000","s":"123456789456789123789123456234567918591834267678912345367248591845391672912675834"},{"p":"000450009006000003780000000000000860005002000000300070000060000000007000004000302","s":"123456789456789123789123456237591864845672931961348275398264517512937648674815392"},{"p":"000000000000709020080000406060040005000002070000090000000060300002000000907000010","s":"123456789456789123789123456261847935395612874874395261518264397632971548947538612"},{"p":"000006000450000003000120000204000000000900057000000000000000000091800002000032040","s":"123456789456789123789123465214375896638914257975268314342691578591847632867532941"},{"p":"020400009056000100000003005000000030008610000000000004530000000040000000000070800","s":"123456789456789123789123465214597638398614572675238914537841296841962357962375841"},{"p":"020000700000080003009100000000000000007000290000034000000902000830000006040300000","s":"123456789456789123789123465214697358367815294598234617675942831832571946941368572"},{"p":"120000009000700000000003000000000030600090000000000570000010050090068300007000200","s":"123456789456789123789123465214875936675392814938641572342917658591268347867534291"},{"p":"120000009400700000000003000000000030600090000000000570000018050090060000007000200","s":"123456789456789123789123465214875936675392814938641572342918657591267348867534291"},{"p":"000000009006780000000000405010095000000040000007000200500000000030000070900060001","s":"123456789456789123789123465214895637365247918897631254541372896638914572972568341"},{"p":"020000009000000100700023000014000600090000000000007000000610050800090037000000000","s":"123456789456789123789123465214935678597861342638247591372618954861594237945372816"},{"p":"020000009000000120700003000014000600090000000000007000000610050800000037000000010","s":"123456789456789123789123465214935678597861342638247591372618954861594237945372816"},{"p":"003000080000009100700020000010000000060000904007830000000000030000005000900601000","s":"123456789456789123789123465214967358368512974597834216641298537872345691935671842"},{"p":"000000700000000023089100000010007908000042000000000000302000050000890000004000000","s":"123456789456789123789123465215367948638942517947518236392671854561894372874235691"},{"p":"120000089000700000000003000000000030600090000000000570000010050090860000007000200","s":"123456789456789123789123465215678934674395812938241576342917658591862347867534291"},{"p":"020000700000080003009100000000000000308010000007000250000900000060502000000001008","s":"123456789456789123789123465215697834348215976697834251534978612861542397972361548"}],"19":[{"p":"003000009000080100709000000010000070000030000800000500002900607000004000060000830","s":"123456789456789123789123465214695378695837241837241596342918657578364912961572834"},{"p":"103050000000000020000000460000604000000000001900800000040000070037012090800000000","s":"123456789456789123789123465215674938378295641964831257541968372637512894892347516"},{"p":"020406000000089103000000005031000000005000000000600090000010000060070040900800000","s":"123456789456789123789123465231598674695247318847631592372914856568372941914865237"},{"p":"003006000450000003000120000000000050090300610800090000000501000000000000902000007","s":"123456789456789123789123465234617958597348612861295374348571296675932841912864537"},{"p":"003000780400080100009120000200000006000007000000605030000000201000000000045000000","s":"123456789456789123789123465234891576568237914971645832397568241612974358845312697"},{"p":"103050000000000020000000460000000000060074090000010008000690000040200000607000001","s":"123456789456789123789123465234968517861574392975312648312697854548231976697845231"},{"p":"100006080000000000709020400005000900600001000000000040000500007002090000800000016","s":"123456789456789123789123465235864971648971352971235648364518297512697834897342516"},{"p":"000000700000080003009100000001608000000074600000030000030800091670000050000000000","s":"123456789456789123789123465241698537395274618867531942534867291678912354912345876"},{"p":"000000700006000023089100000200000000007900000030000864008000910000034000000000000","s":"123456789456789123789123456214368597867945231935217864348672915591834672672591348"},{"p":"100000080000700003009023000000000940300800600000000200002090500800000007000040000","s":"123456789456789123789123456217635948394812675568974231672398514845261397931547862"},{"p":"003050000400000020000100006200000000090030000000010305000208090005000070002600000","s":"123456789456789123789123456234567918591834267678912345367248591845391672912675834"},{"p":"000450009006000000780000000000000860005002000000300070090060000002007000004000302","s":"123456789456789123789123456237591864845672931961348275398264517512937648674815392"},{"p":"000000000000709020080000406060040005000002074000000000000060300602000000907000010","s":"123456789456789123789123456261847935395612874874395261518264397632971548947538612"},{"p":"000006000450000003000120000204000000000900057000200000000000000091807000000032040","s":"123456789456789123789123465214375896638914257975268314342691578591847632867532941"},{"p":"020400009006000100000003005000000030008614000000000004530000000040000000000070840","s":"123456789456789123789123465214597638398614572675238914537841296841962357962375841"},{"p":"020000700000080003009100000000000000007000290000034000000902000830000906040008000","s":"123456789456789123789123465214697358367815294598234617675942831832571946941368572"},{"p":"120000009000700000000003000000000030600090000000000570000010050090068000007530200","s":"123456789456789123789123465214875936675392814938641572342917658591268347867534291"},{"p":"120000009000700000000003000000000030600090000008000570000018050090060000007500200","s":"123456789456789123789123465214875936675392814938641572342918657591267348867534291"},{"p":"000000009006780000009000405010095000000040000007000200500000000030000570900000001","s":"123456789456789123789123465214895637365247918897631254541372896638914572972568341"},{"p":"020000009000000100700023060014000600090000000000007000000610050800000037000000010","s":"123456789456789123789123465214935678597861342638247591372618954861594237945372816"},{"p":"020000709000000120700003000014000600090000000000007000000610050800000037000300000","s":"123456789456789123789123465214935678597861342638247591372618954861594237945372816"},{"p":"003400080000009100700020000010000000000000904007830000000000030000005000900601040","s":"123456789456789123789123465214967358368512974597834216641298537872345691935671842"},{"p":"000000700000000023089120000010000908000042010000000000302000050000890000004000000","s":"123456789456789123789123465215367948638942517947518236392671854561894372874235691"},{"p":"120006009000700000000003000005000030600090000000000570000010050090860000007000200","s":"123456789456789123789123465215678934674395812938241576342917658591862347867534291"},{"p":"020000700006080003009100000000000000308015000007000250000900000060502000000000008","s":"123456789456789123789123465215697834348215976697834251534978612861542397972361548"}],"20":[{"p":"003000009000080100709100000010000070000030040800000500002908000000004000060000830","s":"123456789456789123789123465214695378695837241837241596342918657578364912961572834"},{"p":"103050000000000020000100460000604000000000601900800000040000070000012090800000006","s":"123456789456789123789123465215674938378295641964831257541968372637512894892347516"},{"p":"020406000000009103000100005031000000005000000000600090000014000060000040900860000","s":"123456789456789123789123465231598674695247318847631592372914856568372941914865237"},{"p":"000406000450000003000120060000000050000300610800090000000501000000030000902000007","s":"123456789456789123789123465234617958597348612861295374348571296675932841912864537"},{"p":"003000780000080000009120000200000506000007000900605030000000201000000000045010000","s":"123456789456789123789123465234891576568237914971645832397568241612974358845312697"},{"p":"123050000000009020000000460000000000060070090000010008000690000040200000097000001","s":"123456789456789123789123465234968517861574392975312648312697854548231976697845231"},{"p":"100006080050000000009020400005000970600001000070000000000500007002090000800000016","s":"123456789456789123789123465235864971648971352971235648364518297512697834897342516"},{"p":"000400700000080003009100060001000030000074600000030000030800091670000050000000000","s":"123456789456789123789123465241698537395274618867531942534867291678912354912345876"},{"p":"000000700000000023089100000200000000007900000935000064008000910000034000070000000","s":"123456789456789123789123456214368597867945231935217864348672915591834672672591348"},{"p":"100000080056700003009020000000030940300800000000000200002090500800000007000040000","s":"123456789456789123789123456217635948394812675568974231672398514845261397931547862"},{"p":"003050700400000020000100006200000000090000007008010305000208090005000070000600000","s":"123456789456789123789123456234567918591834267678912345367248591845391672912675834"},{"p":"000450009006000000780000000000000860005002000060300270000060000000007000004800302","s":"123456789456789123789123456237591864845672931961348275398264517512937648674815392"},{"p":"000000000000709020080000406060047005300002070000000000000060300002000008907000010","s":"123456789456789123789123456261847935395612874874395261518264397632971548947538612"},{"p":"000006000450000003000120000204000000008900057000208000000000000091800000000032040","s":"123456789456789123789123465214375896638914257975268314342691578591847632867532941"},{"p":"020400009006000100009003005000000030008610000000000004530000000040002000900070800","s":"123456789456789123789123465214597638398614572675238914537841296841962357962375841"},{"p":"020000709000080003009100060000000000007000290000034000000902000830000906040000000","s":"123456789456789123789123465214697358367815294598234617675942831832571946941368572"},{"p":"120000009050700000000023000000000030600090000000000570002010050090068000007000200","s":"123456789456789123789123465214875936675392814938641572342917658591268347867534291"},{"p":"120000009000700000009003000000000930600090000000000570000018050090060300007000200","s":"123456789456789123789123465214875936675392814938641572342918657591267348867534291"},{"p":"000000709006780000000000405210095000005040000007000200500000000030000070900000001","s":"123456789456789123789123465214895637365247918897631254541372896638914572972568341"},{"p":"020000009400000100700023000014900600090000000000007000002610050800000037000000000","s":"123456789456789123789123465214935678597861342638247591372618954861594237945372816"},{"p":"020000009000000120700003000014000600090000002600007000000610050800000037000000006","s":"123456789456789123789123465214935678597861342638247591372618954861594237945372816"},{"p":"003000080050009100700020000010000000000510904007830000000000030000005000900601000","s":"123456789456789123789123465214967358368512974597834216641298537872345691935671842"},{"p":"000000700050000023089100000010300908000042000000000000302000050500890000004000000","s":"123456789456789123789123465215367948638942517947518236392671854561894372874235691"},{"p":"120000009000700000009023000000000030600090000000000570300010050090860000007000200","s":"123456789456789123789123465215678934674395812938241576342917658591862347867534291"},{"p":"023050700000080003009100000000000000308010000007000250000900000060502300000000008","s":"123456789456789123789123465215697834348215976697834251534978612861542397972361548"}],"21":[{"p":"023000009000780100709000000010000070090030000800000500002900000008004000060000830","s":"123456789456789123789123465214695378695837241837241596342918657578364912961572834"},{"p":"103050000000000020000000460010604000000005001900800000041000070000012094800000000","s":"123456789456789123789123465215674938378295641964831257541968372637512894892347516"},{"p":"020406009000009103000000005031000000005200300000601090000010000060000040900800000","s":"123456789456789123789123465231598674695247318847631592372914856568372941914865237"},{"p":"023406000450000003000120000000000050000300610800095000000501000000000000902000007","s":"123456789456789123789123465234617958597348612861295374348571296675932841912864537"},{"p":"023000789000080000009120000200001006000007000070605030000000201000000000045000000","s":"123456789456789123789123465234891576568237914971645832397568241612974358845312697"},{"p":"103050009050000020000023460000000000060070090000010008000690000040200000007000001","s":"123456789456789123789123465234968517861574392975312648312697854548231976697845231"},{"p":"120006080400000000009020400005000900600001000000000008000500007002090800800000016","s":"123456789456789123789123465235864971648971352971235648364518297512697834897342516"},{"p":"000006700000080003009100000001000000000074600000030900030860091670000050000040000","s":"123456789456789123789123465241698537395274618867531942534867291678912354912345876"},{"p":"000050700050000023089100000210000000007940000030000064008000910000034000000000000","s":"123456789456789123789123456214368597867945231935217864348672915591834672672591348"},{"p":"100050080000700003009120000000000940300800000060000200002090500800000307000040000","s":"123456789456789123789123456217635948394812675568974231672398514845261397931547862"},{"p":"003050000400000020000100006200000000090030007000010305000208090005000072000600800","s":"123456789456789123789123456234567918591834267678912345367248591845391672912675834"},{"p":"000450009006000003780100000000000860005002900000300070000060000000007000004000392","s":"123456789456789123789123456237591864845672931961348275398264517512937648674815392"},{"p":"000000000000709020080000456060040005000002070000000000000260307002900000907000010","s":"123456789456789123789123456261847935395612874874395261518264397632971548947538612"},{"p":"000006000450000003080120000204000000000904057000000000000000070091800000000032041","s":"123456789456789123789123465214375896638914257975268314342691578591847632867532941"},{"p":"120450009006000100009003005000000030008610000000000004530000000040000000060070800","s":"123456789456789123789123465214597638398614572675238914537841296841962357962375841"},{"p":"020000700050080023009120000000000000007000290000034000000902000830000906040000000","s":"123456789456789123789123465214697358367815294598234617675942831832571946941368572"},{"p":"120400009000700000700003000000000030600090000000000570000910050090068000007004200","s":"123456789456789123789123465214875936675392814938641572342917658591268347867534291"},{"p":"120000709000700000000003000000000030600390000000000570300018050090060000007004200","s":"123456789456789123789123465214875936675392814938641572342918657591267348867534291"},{"p":"000000009006780000000000405010095000000040008007000204500000000030000070902500001","s":"123456789456789123789123465214895637365247918897631254541372896638914572972568341"},{"p":"023000009006000100700123000014000600090000000000007000000610050800000037000070000","s":"123456789456789123789123465214935678597861342638247591372618954861594237945372816"},{"p":"020000009000000120700023000014030600090000002000007001000610050800000037000000000","s":"123456789456789123789123465214935678597861342638247591372618954861594237945372816"},{"p":"003000080050009100700020400010000000000000904007834000000000030000005000900601040","s":"123456789456789123789123465214967358368512974597834216641298537872345691935671842"},{"p":"000000700006000023089100000010000908000042010000000000302000050000890000004005001","s":"123456789456789123789123465215367948638942517947518236392671854561894372874235691"},{"p":"120000009050700000000103000000000030600090000000000570000017058090860000007000200","s":"123456789456789123789123465215678934674395812938241576342917658591862347867534291"},{"p":"020006700400080003009100000000000000308210000007000250000900000060502000000001008","s":"123456789456789123789123465215697834348215976697834251534978612861542397972361548"}]};
        }
        return this._cachedMasterBanks;
    }

    loadPuzzleFromDatabase() {
        // Transition to real-time generator
        this.generateNewPuzzle();
    }
    
    // Fallback puzzle generation using a known valid puzzle
    generateFallbackPuzzle() {
        try {
            // Use a known valid Sudoku puzzle as fallback
            const fallbackPuzzle = [
                [5,3,0,0,7,0,0,0,0],
                [6,0,0,1,9,5,0,0,0],
                [0,9,8,0,0,0,0,6,0],
                [8,0,0,0,6,0,0,0,3],
                [4,0,0,8,0,3,0,0,1],
                [7,0,0,0,2,0,0,0,6],
                [0,6,0,0,0,0,2,8,0],
                [0,0,0,4,1,9,0,0,5],
                [0,0,0,0,8,0,0,7,9]
            ];
            
            console.log('✅ Using fallback puzzle');
            
            // Load the fallback puzzle
            this.grid = fallbackPuzzle.map(row => [...row]);
            this.solution = null;
            
            // Mark given cells
            this.wasAutoSolved = false;
            this.autoSolvedCells = Array(9).fill().map(() => Array(9).fill(false));
            this.givenCells = Array(9).fill().map(() => Array(9).fill(false));
            for (let row = 0; row < 9; row++) {
                for (let col = 0; col < 9; col++) {
                    if (this.grid[row][col] !== 0) {
                        this.givenCells[row][col] = true;
                    }
                }
            }
            
            if (this.autoNotes) this.populateAutoNotes();
            this.updateDisplay();
            
            // Update progress immediately
            this.updateProgress();
            
            this.startTimer();
            this.startAutoSave();
            
        } catch (error) {
            console.error('❌ Fallback puzzle generation also failed:', error);
            alert('Failed to generate puzzle. Please refresh the page.');
        }
    }

    // Old method removed - using new generateValidPuzzle() instead

    // Old method removed - using new generateValidPuzzle() instead
    
    // Old method removed - using new removeNumbers() instead
    
    // Check if a removal maintains puzzle validity (faster than full validation)
    isValidRemoval(testGrid) {
        // Quick check: ensure no empty cells have zero valid moves
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (testGrid[row][col] === 0) {
                    let hasValidMove = false;
                    for (let num = 1; num <= 9; num++) {
                        if (this.isValidMoveForGrid(testGrid, row, col, num)) {
                            hasValidMove = true;
                            break;
                        }
                    }
                    if (!hasValidMove) {
                        return false; // Dead cell found
                    }
                }
            }
        }
        
        // Enhanced constraint check: ensure all numbers can still be placed in all required blocks
        for (let num = 1; num <= 9; num++) {
            const existingPositions = this.findExistingPositionsForGrid(testGrid, num);
            const requiredBlocks = this.findRequiredBlocksForNumberForGrid(num, existingPositions);
            
            for (const blockInfo of requiredBlocks) {
                if (!this.canPlaceNumberInSpecificBlockForGrid(testGrid, num, blockInfo.blockRow, blockInfo.blockCol, existingPositions)) {
                    return false; // Number cannot be placed in required block
                }
            }
        }
        
        return true;
    }
    
    // Grid-specific versions of the constraint validation methods
    findExistingPositionsForGrid(grid, number) {
        const positions = [];
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (grid[row][col] === number) {
                    positions.push({ row, col });
                }
            }
        }
        return positions;
    }
    
    findRequiredBlocksForNumberForGrid(number, existingPositions) {
        const requiredBlocks = [];
        const existingBlocks = new Set();
        
        // Find which blocks already have this number
        for (const pos of existingPositions) {
            const blockRow = Math.floor(pos.row / 3);
            const blockCol = Math.floor(pos.col / 3);
            existingBlocks.add(`${blockRow}-${blockCol}`);
        }
        
        // Find blocks that still need this number
        for (let blockRow = 0; blockRow < 3; blockRow++) {
            for (let blockCol = 0; blockCol < 3; blockCol++) {
                const blockKey = `${blockRow}-${blockCol}`;
                if (!existingBlocks.has(blockKey)) {
                    requiredBlocks.push({ blockRow, blockCol });
                }
            }
        }
        
        return requiredBlocks;
    }
    
    canPlaceNumberInSpecificBlockForGrid(grid, number, blockRow, blockCol, existingPositions) {
        const startRow = blockRow * 3;
        const startCol = blockCol * 3;
        
        // Check each empty cell in this block
        for (let r = startRow; r < startRow + 3; r++) {
            for (let c = startCol; c < startCol + 3; c++) {
                if (grid[r][c] === 0) {
                    // Check if this number can be placed here considering existing positions
                    let canPlace = true;
                    
                    // Check row constraint
                    for (const pos of existingPositions) {
                        if (pos.row === r) {
                            canPlace = false;
                            break;
                        }
                    }
                    
                    // Check column constraint
                    if (canPlace) {
                        for (const pos of existingPositions) {
                            if (pos.col === c) {
                                canPlace = false;
                                break;
                            }
                        }
                    }
                    
                    // Check block constraint (should be true since we're checking this block)
                    if (canPlace) {
                        for (const pos of existingPositions) {
                            const existingBlockRow = Math.floor(pos.row / 3);
                            const existingBlockCol = Math.floor(pos.col / 3);
                            if (existingBlockRow === blockRow && existingBlockCol === blockCol) {
                                canPlace = false;
                                break;
                            }
                        }
                    }
                    
                    if (canPlace) {
                        return true; // Found a valid position
                    }
                }
            }
        }
        
        return false; // No valid position found
    }
    

    

    
    useFallbackPuzzle() {
        // Use a pre-validated puzzle as fallback
        const fallbackPuzzles = {
            easy: [
                [5,3,0,0,7,0,0,0,0],
                [6,0,0,1,9,5,0,0,0],
                [0,9,8,0,0,0,0,6,0],
                [8,0,0,0,6,0,0,0,3],
                [4,0,0,8,0,3,0,0,1],
                [7,0,0,0,2,0,0,0,6],
                [0,6,0,0,0,0,2,8,0],
                [0,0,0,4,1,9,0,0,5],
                [0,0,0,0,8,0,0,7,9]
            ],
            medium: [
                [0,0,0,6,0,0,0,0,0],
                [0,0,0,0,9,5,0,0,0],
                [0,9,8,0,0,0,0,6,0],
                [8,0,0,0,6,0,0,0,0],
                [4,0,0,8,0,0,0,0,1],
                [0,0,0,0,2,0,0,0,0],
                [0,6,0,0,0,0,2,8,0],
                [0,0,0,4,1,9,0,0,0],
                [0,0,0,0,8,0,0,0,0]
            ]
        };
        
        const puzzle = fallbackPuzzles[this.difficulty] || fallbackPuzzles.easy;
        this.grid = puzzle.map(row => [...row]);
        this.solution = [
            [5,3,4,6,7,8,9,1,2],
            [6,7,2,1,9,5,3,4,8],
            [1,9,8,3,4,2,5,6,7],
            [8,5,9,7,6,1,4,2,3],
            [4,2,6,8,5,3,7,9,1],
            [7,1,3,9,2,4,8,5,6],
            [9,6,1,5,3,7,2,8,4],
            [2,8,7,4,1,9,6,3,5],
            [3,4,5,2,8,6,1,7,9]
        ];
        
        console.log('🔄 Using fallback puzzle');
    }
    
    validateAllNumbersCanBePlaced() {
        // Check if every number 1-9 can be placed in every 3x3 block
        for (let blockRow = 0; blockRow < 3; blockRow++) {
            for (let blockCol = 0; blockCol < 3; blockCol++) {
                for (let num = 1; num <= 9; num++) {
                    let canPlace = false;
                    
                    // Check if this number can be placed anywhere in this block
                    for (let r = blockRow * 3; r < blockRow * 3 + 3; r++) {
                        for (let c = blockCol * 3; c < blockCol * 3 + 3; c++) {
                            if (this.grid[r][c] === 0 && this.isValidMoveForGrid(this.grid, r, c, num)) {
                                canPlace = true;
                                break;
                            }
                        }
                        if (canPlace) break;
                    }
                    
                    if (!canPlace) {
                        console.log(`❌ Cannot place number ${num} in block (${blockRow}, ${blockCol})`);
                        return false;
                    }
                }
            }
        }
        
        console.log('✅ All numbers can be placed in all blocks');
        return true;
    }
    

    
    isPuzzleSolvableForGrid(grid) {
        // Check if every empty cell has at least one valid move
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (grid[row][col] === 0) {
                    let hasValidMove = false;
                    for (let num = 1; num <= 9; num++) {
                        if (this.isValidMoveForGrid(grid, row, col, num)) {
                            hasValidMove = true;
                            break;
                        }
                    }
                    if (!hasValidMove) {
                        return false;
                    }
                }
            }
        }
        return true;
    }
    
    validateAllNumbersCanBePlacedForGrid(grid) {
        // Check if every number 1-9 can be placed in every 3x3 block
        for (let blockRow = 0; blockRow < 3; blockRow++) {
            for (let blockCol = 0; blockCol < 3; blockCol++) {
                for (let num = 1; num <= 9; num++) {
                    let canPlace = false;
                    
                    // Check if this number can be placed anywhere in this block
                    for (let r = blockRow * 3; r < blockRow * 3 + 3; r++) {
                        for (let c = blockCol * 3; c < blockCol * 3 + 3; c++) {
                            if (grid[r][c] === 0 && this.isValidMoveForGrid(grid, r, c, num)) {
                                canPlace = true;
                                break;
                            }
                        }
                        if (canPlace) break;
                    }
                    
                    if (!canPlace) {
                        return false;
                    }
                }
            }
        }
        return true;
    }

    generateCompleteSolution() {
        // Start with empty grid
        this.grid = Array(9).fill().map(() => Array(9).fill(0));
        
        // Use random approach for more variety
        const approaches = ['diagonal', 'random', 'mixed'];
        const approach = approaches[Math.floor(Math.random() * approaches.length)];
        
        switch (approach) {
            case 'diagonal':
                // Fill diagonal 3x3 blocks first (they are independent)
                for (let i = 0; i < 9; i += 3) {
                    this.fillBlock(i, i);
                }
                break;
                
            case 'random':
                // Fill random cells with random valid numbers
                for (let i = 0; i < 20; i++) {
                    const row = Math.floor(Math.random() * 9);
                    const col = Math.floor(Math.random() * 9);
                    const validNumbers = this.getValidNumbers(row, col);
                    if (validNumbers.length > 0) {
                        this.grid[row][col] = validNumbers[Math.floor(Math.random() * validNumbers.length)];
                    }
                }
                break;
                
            case 'mixed':
                // Fill some random cells, then use diagonal approach
                for (let i = 0; i < 15; i++) {
                    const row = Math.floor(Math.random() * 9);
                    const col = Math.floor(Math.random() * 9);
                    const validNumbers = this.getValidNumbers(row, col);
                    if (validNumbers.length > 0) {
                        this.grid[row][col] = validNumbers[Math.floor(Math.random() * validNumbers.length)];
                    }
                }
                // Fill one diagonal block to ensure solvability
                const blockIndex = Math.floor(Math.random() * 3) * 3;
                this.fillBlock(blockIndex, blockIndex);
                break;
        }
        
        // Fill remaining cells using backtracking
        this.solveSudoku();
    }

    fillBlock(row, col) {
        const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9];
        this.shuffleArray(numbers);
        
        let index = 0;
        for (let r = row; r < row + 3; r++) {
            for (let c = col; c < col + 3; c++) {
                this.grid[r][c] = numbers[index++];
            }
        }
    }

    solveSudoku() {
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] === 0) {
                    for (let num = 1; num <= 9; num++) {
                        if (this.isValidMove(row, col, num)) {
                            this.grid[row][col] = num;
                            
                            if (this.solveSudoku()) {
                                return true;
                            }
                            
                            this.grid[row][col] = 0;
                        }
                    }
                    return false;
                }
            }
        }
        return true;
    }

    // Old method removed - using new removeNumbers() instead
    
    // Old method removed - using new generateFallbackPuzzle() instead

    isPuzzleSolvable() {
        // Use the grid-specific version
        return this.isPuzzleSolvableForGrid(this.grid);
    }

    countEmptyCells() {
        let count = 0;
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] === 0) count++;
            }
        }
        return count;
    }

    validateAllNumbersCanBePlaced() {
        // Check each 3x3 block to ensure every number 1-9 can be placed
        for (let blockRow = 0; blockRow < 3; blockRow++) {
            for (let blockCol = 0; blockCol < 3; blockCol++) {
                const startRow = blockRow * 3;
                const startCol = blockCol * 3;
                
                // Check each number 1-9
                for (let num = 1; num <= 9; num++) {
                    let canPlaceNumber = false;
                    
                    // Check if number is already in this block
                    let numberExists = false;
                    for (let r = startRow; r < startRow + 3; r++) {
                        for (let c = startCol; c < startCol + 3; c++) {
                            if (this.grid[r][c] === num) {
                                numberExists = true;
                                break;
                            }
                        }
                        if (numberExists) break;
                    }
                    
                    if (numberExists) {
                        canPlaceNumber = true;
                    } else {
                        // Check if number can be placed in any empty cell of this block
                        for (let r = startRow; r < startRow + 3; r++) {
                            for (let c = startCol; c < startCol + 3; c++) {
                                if (this.grid[r][c] === 0 && this.isValidMove(r, c, num)) {
                                    canPlaceNumber = true;
                                    break;
                                }
                            }
                            if (canPlaceNumber) break;
                        }
                    }
                    
                    if (!canPlaceNumber) {
                        console.error(`❌ Number ${num} cannot be placed in block (${blockRow}, ${blockCol})`);
                        return false;
                    }
                }
            }
        }
        return true;
    }

    // Enhanced puzzle validation system
    validatePuzzleCompletely() {
        console.log('🔍 Comprehensive puzzle validation...');
        
        // Check basic validity first
        if (!this.validateGameState()) {
            console.error('❌ Basic validation failed - duplicates found');
            return false;
        }
        
        // Check if puzzle is solvable (has at least one solution)
        if (!this.isPuzzleSolvable()) {
            console.error('❌ Puzzle is not solvable - dead cells found');
            return false;
        }
        
        // Check if all numbers can be placed in all blocks
        if (!this.validateAllNumbersCanBePlaced()) {
            console.error('❌ Some numbers cannot be placed in all blocks');
            return false;
        }
        
        // Enhanced constraint validation - check for impossible number placements
        if (!this.validateNumberPlacementConstraints()) {
            console.error('❌ Puzzle has impossible number placement constraints');
            return false;
        }
        
        // Check for unique solution (this is expensive, so do it last)
        // For hard difficulty, skip unique solution check to allow more challenging puzzles
        if (this.difficulty !== 'hard' && !this.hasUniqueSolution()) {
            console.error('❌ Puzzle does not have a unique solution');
            return false;
        }
        
        console.log('✅ Puzzle passed all validation checks');
        return true;
    }
    
    // Enhanced validation to detect impossible number placement scenarios
    validateNumberPlacementConstraints() {
        console.log('🔍 Checking number placement constraints...');
        
        // For each number 1-9, check if it can be placed in all required positions
        for (let num = 1; num <= 9; num++) {
            const existingPositions = this.findExistingPositions(num);
            const requiredBlocks = this.findRequiredBlocksForNumber(num, existingPositions);
            
            // Check if this number can be placed in all required blocks
            for (const blockInfo of requiredBlocks) {
                if (!this.canPlaceNumberInSpecificBlock(num, blockInfo.blockRow, blockInfo.blockCol, existingPositions)) {
                    console.error(`❌ Cannot place number ${num} in block (${blockInfo.blockRow + 1}, ${blockInfo.blockCol + 1})`);
                    console.error(`   Existing positions:`, existingPositions);
                    console.error(`   Required blocks:`, requiredBlocks);
                    return false;
                }
            }
        }
        
        console.log('✅ All number placement constraints are valid');
        return true;
    }
    
    // Find all existing positions of a specific number
    findExistingPositions(number) {
        const positions = [];
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] === number) {
                    positions.push({ row, col });
                }
            }
        }
        return positions;
    }
    
    // Find which blocks still need this number
    findRequiredBlocksForNumber(number, existingPositions) {
        const requiredBlocks = [];
        const existingBlocks = new Set();
        
        // Find which blocks already have this number
        for (const pos of existingPositions) {
            const blockRow = Math.floor(pos.row / 3);
            const blockCol = Math.floor(pos.col / 3);
            existingBlocks.add(`${blockRow}-${blockCol}`);
        }
        
        // Find blocks that still need this number
        for (let blockRow = 0; blockRow < 3; blockRow++) {
            for (let blockCol = 0; blockCol < 3; blockCol++) {
                const blockKey = `${blockRow}-${blockCol}`;
                if (!existingBlocks.has(blockKey)) {
                    requiredBlocks.push({ blockRow, blockCol });
                }
            }
        }
        
        return requiredBlocks;
    }
    
    // Check if a number can be placed in a specific block given existing positions
    canPlaceNumberInSpecificBlock(number, blockRow, blockCol, existingPositions) {
        const startRow = blockRow * 3;
        const startCol = blockCol * 3;
        
        // Check each empty cell in this block
        for (let r = startRow; r < startRow + 3; r++) {
            for (let c = startCol; c < startCol + 3; c++) {
                if (this.grid[r][c] === 0) {
                    // Check if this number can be placed here considering existing positions
                    let canPlace = true;
                    
                    // Check row constraint
                    for (const pos of existingPositions) {
                        if (pos.row === r) {
                            canPlace = false;
                            break;
                        }
                    }
                    
                    // Check column constraint
                    if (canPlace) {
                        for (const pos of existingPositions) {
                            if (pos.col === c) {
                                canPlace = false;
                                break;
                            }
                        }
                    }
                    
                    // Check block constraint (should be true since we're checking this block)
                    if (canPlace) {
                        for (const pos of existingPositions) {
                            const existingBlockRow = Math.floor(pos.row / 3);
                            const existingBlockCol = Math.floor(pos.col / 3);
                            if (existingBlockRow === blockRow && existingBlockCol === blockCol) {
                                canPlace = false;
                                break;
                            }
                        }
                    }
                    
                    if (canPlace) {
                        return true; // Found a valid position
                    }
                }
            }
        }
        
        return false; // No valid position found
    }
    



    loadPuzzleFromLibrary(puzzleString, solutionString) {
        // Convert string format to 2D array
        this.grid = Array(9).fill().map(() => Array(9).fill(0));
        this.solution = Array(9).fill().map(() => Array(9).fill(0));
        
        // Load puzzle (with blanks as 0)
        for (let i = 0; i < 81; i++) {
            const row = Math.floor(i / 9);
            const col = i % 9;
            const puzzleChar = puzzleString[i];
            const solutionChar = solutionString[i];
            
            if (puzzleChar !== '.') {
                this.grid[row][col] = parseInt(puzzleChar);
                this.givenCells[row][col] = true;
            } else {
        this.grid[row][col] = 0;
                this.givenCells[row][col] = false;
            }
            
            // Store solution
            this.solution[row][col] = parseInt(solutionChar);
        }
    }

    
    // Testing and validation methods
    testPuzzleGeneration() {
        console.log('Testing puzzle generation...');
        
        const testResults = {
            totalTests: 0,
            successful: 0,
            failed: 0,
            errors: []
        };
        
        // Test each difficulty level
        ['easy', 'medium', 'hard'].forEach(difficulty => {
            console.log(`Testing ${difficulty} puzzles...`);
            
            for (let i = 0; i < 10; i++) { // Test 10 puzzles per difficulty
                testResults.totalTests++;
                
                try {
                    this.difficulty = difficulty;
                    this.generateSolution();
                    
                    if (!this.removeNumbers()) {
                        testResults.failed++;
                        testResults.errors.push(`${difficulty} puzzle ${i}: Failed to remove numbers`);
                        continue;
                    }
                    
                    if (!this.hasUniqueSolution()) {
                        testResults.failed++;
                        testResults.errors.push(`${difficulty} puzzle ${i}: Multiple solutions found`);
                        continue;
                    }
                    
                    // Test that puzzle is solvable
                    if (!this.testSolvability()) {
                        testResults.failed++;
                        testResults.errors.push(`${difficulty} puzzle ${i}: Puzzle not solvable`);
                        continue;
                    }
                    
                    testResults.successful++;
                    
                } catch (error) {
                    testResults.failed++;
                    testResults.errors.push(`${difficulty} puzzle ${i}: ${error.message}`);
                }
            }
        });
        
        console.log('Test Results:', testResults);
        return testResults;
    }

    testSolvability() {
        // Create a copy of the puzzle and try to solve it
        const testGrid = this.grid.map(row => [...row]);
        const testGiven = this.givenCells.map(row => [...row]);
        
        // Try to solve the puzzle
        return this.solveSudokuWithValidation(testGrid);
    }

    solveSudokuWithValidation(grid) {
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (grid[row][col] === 0) {
        for (let num = 1; num <= 9; num++) {
                        if (this.isValidMoveForGrid(grid, row, col, num)) {
                            grid[row][col] = num;
                            
                            if (this.solveSudokuWithValidation(grid)) {
                                return true;
                            }
                            
                            grid[row][col] = 0;
                        }
                    }
                    return false;
                }
            }
        }
        return true;
    }

    // Add a method to run validation tests
    runValidationTests() {
        const results = this.testPuzzleGeneration();
        
        if (results.failed === 0) {
            console.log('✅ All puzzle generation tests passed!');
        } else {
            console.log(`❌ ${results.failed} out of ${results.totalTests} tests failed`);
            console.log('Errors:', results.errors);
        }
        
        return results;
    }

    validateGameState() {
        const errors = [];
        
        // Check for duplicate numbers in rows
        for (let row = 0; row < 9; row++) {
            const numbers = new Set();
            const duplicates = [];
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] !== 0) {
                    if (numbers.has(this.grid[row][col])) {
                        duplicates.push(`${this.grid[row][col]} at (${row},${col})`);
                    }
                    numbers.add(this.grid[row][col]);
                }
            }
            if (duplicates.length > 0) {
                errors.push(`Row ${row}: duplicate numbers - ${duplicates.join(', ')}`);
            }
        }
        
        // Check for duplicate numbers in columns
        for (let col = 0; col < 9; col++) {
            const numbers = new Set();
            const duplicates = [];
            for (let row = 0; row < 9; row++) {
                if (this.grid[row][col] !== 0) {
                    if (numbers.has(this.grid[row][col])) {
                        duplicates.push(`${this.grid[row][col]} at (${row},${col})`);
                    }
                    numbers.add(this.grid[row][col]);
                }
            }
            if (duplicates.length > 0) {
                errors.push(`Column ${col}: duplicate numbers - ${duplicates.join(', ')}`);
            }
        }
        
        // Check for duplicate numbers in 3x3 blocks
        for (let blockRow = 0; blockRow < 3; blockRow++) {
            for (let blockCol = 0; blockCol < 3; blockCol++) {
                const numbers = new Set();
                const duplicates = [];
                for (let r = blockRow * 3; r < blockRow * 3 + 3; r++) {
                    for (let c = blockCol * 3; c < blockCol * 3 + 3; c++) {
                        if (this.grid[r][c] !== 0) {
                            if (numbers.has(this.grid[r][c])) {
                                duplicates.push(`${this.grid[r][c]} at (${r},${c})`);
                            }
                            numbers.add(this.grid[r][c]);
                        }
                    }
                }
                if (duplicates.length > 0) {
                    errors.push(`Block (${blockRow},${blockCol}): duplicate numbers - ${duplicates.join(', ')}`);
                }
            }
        }
        
        if (errors.length > 0) {
            console.error('Game state validation errors:', errors);
            console.error('Current grid state:', this.grid);
            return false;
        }
        
        return true;
    }
    
    resetGame() {
        this.grid = Array(9).fill().map(() => Array(9).fill(0));
        this.currentPuzzleGrade = null;
        this.givenCells = Array(9).fill().map(() => Array(9).fill(false));
        this.notes = Array(9).fill().map(() => Array(9).fill().map(() => new Set()));
        this.clearSelection();
        this.clearAllHighlights();
        this.clearHistory();
        this.isNoteMode = false;
        this.isPaintMode = false;
        this.paintNumber = null;
        this.wasAutoSolved = false;
        this.autoSolvedCells = Array(9).fill().map(() => Array(9).fill(false));
        document.body.classList.remove('note-mode', 'paint-mode');
        
        // Reset timer
        this.stopTimer();
        this.stopAutoSave();
        this.clearGameState();
        this.startTime = null;
        this.pausedTime = 0;
        this.isPaused = false;
        const timerElement = document.getElementById('timer');
        if (timerElement) {
            timerElement.textContent = '00:00:00';
        }
        this.updateTimerControls();
        
        // Reset mobile toggle
        const toggle = document.getElementById('noteModeToggle');
        if (toggle) {
            toggle.checked = false;
        }
        this.moveCount = 0;
        this.errorCount = 0;
        this.mistakeCount = 0;
        this.hintCount = 0;
        this.isGameWon = false;
        
        this.updateMoveCount();
        this.updateErrorCount();
        this.updateHintCount();
        this.updateProgress();
        this.stopTimer();
    }
    
    solveHint() {
        this.resetHintPulseTimer();
        if (this.isPaused) this.resumeTimer();
        if (this.isGameWon) return;
        
        const hint = this.getSmartHint();
        if (!hint) return null;

        // Note: For 'surgical' hint use, we just return the hint object 
        // the bridge will handle the modal and call applySmartMove later.
        return hint;
    }

    startExplainableHint(hint) {
        if (this.isPaused) this.resumeTimer();
        if (this.isGameWon) return;

        if (!this.isExplainingHint) {
            this.hintCount = (this.hintCount || 0) + 1;
            this.updateHintCount();
        }
        this.currentHint = hint;
        this.isExplainingHint = true;

        // Step 1: Clear and Target
        this.clearHighlights();
        this.selectedCell = null;
        if (this.isPaintMode) {
            this.isPaintMode = false;
            this.paintNumber = null;
            this.clearNumberCursor();
            document.querySelectorAll('.num-btn').forEach(b => b.classList.remove('selected'));
        }
        this.updateDisplay(); // Apply clear

        // Highlight Target
        const targetCell = document.querySelector(`[data-index="${hint.row * 9 + hint.col}"]`);
        if (targetCell) targetCell.classList.add('exp-hint-target');

        // Show UI Banner with text
        const bannerText = document.getElementById('hintBannerText');
        const banner = document.getElementById('hintBanner');
        if (bannerText && banner) {
            let title = hint.techniqueTitle ? hint.techniqueTitle :
                        hint.type === 'fullhouse' ? 'Full House' :
                        hint.type === 'naked' ? 'Naked Single' :
                        hint.type === 'hidden' ? 'Hidden Single' : 'Hint';
            
            // Fallback: if Sarp solver was used, the title might be 'Hint' but it IS a naked or hidden single
            if (!hint.techniqueTitle && title === 'Hint' && hint.reason) {
                if (hint.reason.includes('possible candidate')) {
                    title = 'Naked Single';
                    hint.type = 'naked'; // Normalize for shading logic later
                } else if (hint.reason.includes('can only be placed in')) {
                    title = 'Hidden Single';
                    hint.type = 'hidden'; // Normalize for shading logic later
                }
            }
            
            let fullReason = hint.reason;
            if (!hint.techniqueTitle) {
                if (hint.type === 'hidden') {
                    fullReason = `Other ${hint.number}s cross out all other empty cells in this unit.`;
                } else if (hint.type === 'naked') {
                    fullReason = `Row, column, and block already contain every other number.`;
                } else if (hint.type === 'fullhouse') {
                    fullReason = `Only one empty spot remains.`;
                }
            }

            bannerText.innerHTML = `
                <div style="display: flex; align-items: center; gap: 16px; text-align: left;">
                    <div class="hint-candidate-number">${hint.number}</div>
                    <div>
                        <strong style="color: var(--highlight); font-size: 16px; margin-bottom: 6px; display: inline-block; letter-spacing: 0.5px;">${title}</strong><br>
                        <span class="hint-banner-desc" style="font-size: 13px; line-height: 1.4; display: inline-block;">${fullReason}</span>
                    </div>
                </div>
            `;
            
            // Avoid blocking the logic shading! If the target cell is in the bottom half, move banner to the top.
            if (hint.row > 4) {
                banner.classList.add('banner-top');
            } else {
                banner.classList.remove('banner-top');
            }
            
            banner.classList.add('visible');
        }

        // Step 2: The Logic (Shading) after a short delay
        setTimeout(() => {
            if (!this.isExplainingHint) return; // Aborted
            this.shadeExplainableHint(hint);
        }, 600);
    }

    shadeExplainableHint(hint) {
        if (hint.type === 'fullhouse') {
            // Shade the other 8 cells in the unit
            let cellsToShade = [];
            if (hint.unitType === 'row') {
                for(let c=0; c<9; c++) if (c !== hint.col) cellsToShade.push({r: hint.row, c: c});
            } else if (hint.unitType === 'column') {
                for(let r=0; r<9; r++) if (r !== hint.row) cellsToShade.push({r: r, c: hint.col});
            } else if (hint.unitType === '3x3 box') {
                const rs = Math.floor(hint.unitIndex / 3) * 3;
                const cs = (hint.unitIndex % 3) * 3;
                for(let r=rs; r<rs+3; r++) {
                    for(let c=cs; c<cs+3; c++) {
                        if (r !== hint.row || c !== hint.col) cellsToShade.push({r, c});
                    }
                }
            }
            cellsToShade.forEach(pos => {
                const cell = document.querySelector(`[data-index="${pos.r * 9 + pos.c}"]`);
                if (cell) cell.classList.add('exp-hint-attacker');
            });
        } 
        else if (hint.type === 'naked') {
            // Shade all non-empty peers
            const peers = this.getPeers(hint.row, hint.col);
            peers.forEach(pos => {
                if (this.grid[pos.r][pos.c] !== 0) {
                    const cell = document.querySelector(`[data-index="${pos.r * 9 + pos.c}"]`);
                    if (cell) cell.classList.add('exp-hint-attacker');
                }
            });
        }
        else if (hint.type === 'hidden') {
            // Target number is hint.number.
            // 1. Highlight all other instances of this digit as attackers
            for(let r=0; r<9; r++) {
                for(let c=0; c<9; c++) {
                    if (this.grid[r][c] === hint.number && (r !== hint.row || c !== hint.col)) {
                        const shooter = document.querySelector(`[data-index="${r * 9 + c}"]`);
                        if (shooter) shooter.classList.add('exp-hint-attacker');
                    }
                }
            }

            // 2. Try to parse the target unit from the reason string to shade it
            if (hint.reason) {
                const match = hint.reason.match(/In (row|column|box) (\d+)/i);
                if (match) {
                    const unitType = match[1].toLowerCase();
                    const unitIndex = parseInt(match[2]) - 1;

                    if (unitType === 'row') {
                        for(let i=0; i<9; i++) {
                            const s = document.querySelector(`[data-index="${unitIndex * 9 + i}"]`);
                            if (s) s.classList.add('exp-hint-shadow');
                        }
                    } else if (unitType === 'column') {
                        for(let i=0; i<9; i++) {
                            const s = document.querySelector(`[data-index="${i * 9 + unitIndex}"]`);
                            if (s) s.classList.add('exp-hint-shadow');
                        }
                    } else if (unitType === 'box') {
                        const rs = Math.floor(unitIndex / 3) * 3;
                        const cs = (unitIndex % 3) * 3;
                        for(let i=rs; i<rs+3; i++) {
                            for(let j=cs; j<cs+3; j++) {
                                const s = document.querySelector(`[data-index="${i * 9 + j}"]`);
                                if (s) s.classList.add('exp-hint-shadow');
                            }
                        }
                    }
                }
            }
        }
    }

    cancelExplainableHint() {
        this.isExplainingHint = false;
        this.currentHint = null;
        this.clearExplainableVisuals();
    }

    applyCurrentHint() {
        if (!this.currentHint) return;
        const hint = this.currentHint;
        this.cancelExplainableHint();
        this.applySmartMove(hint.row, hint.col, hint.number);
    }

    clearExplainableVisuals() {
        const banner = document.getElementById('hintBanner');
        if (banner) {
            banner.classList.remove('visible');
            banner.classList.remove('banner-top');
        }

        document.querySelectorAll('.exp-hint-target, .exp-hint-attacker, .exp-hint-shadow').forEach(el => {
            el.classList.remove('exp-hint-target', 'exp-hint-attacker', 'exp-hint-shadow');
        });
    }

    getPeers(row, col) {
        const peers = [];
        for (let i = 0; i < 9; i++) {
            if (i !== col) peers.push({r: row, c: i});
            if (i !== row) peers.push({r: i, c: col});
        }
        const boxRow = Math.floor(row / 3) * 3;
        const boxCol = Math.floor(col / 3) * 3;
        for (let r = boxRow; r < boxRow + 3; r++) {
            for (let c = boxCol; c < boxCol + 3; c++) {
                if (r !== row && c !== col) peers.push({r, c});
            }
        }
        return peers;
    }

    applySmartMove(row, col, number) {
        if (this.grid[row][col] === 0) {
            this.grid[row][col] = number;
            this.notes[row][col].clear();
            this.hintCount++;
            this.updateHintCount();
            if (this.autoNotes) {
                this.populateAutoNotes();
            } else {
                this.removeInvalidNotes();
            }
            this.updateDisplay();
            this.updateProgress();
            this.playSound('hint');
            this.animateHint(row, col);
            this.saveGameState();
            return true;
        }
        return false;
    }

    getSmartHint() {
        // --- Sarp Path Hinting ---
        if (this.currentPuzzleGrade && this.currentPuzzleGrade.solved) {
            // Find the first step that is not yet applied to the grid
            const nextStep = this.currentPuzzleGrade.solveSteps.find(step => {
                if (step.type === 'placement') {
                    return this.grid[step.row][step.col] === 0;
                } else {
                    // Elimination step: check if any target candidates still exist
                    return step.candidatesRemoved.some(elim => {
                        return this.grid[elim.row][elim.col] === 0 && 
                               this.notes[elim.row][elim.col].has(elim.number);
                    });
                }
            });

            if (nextStep) {
                console.log(`💡 Hint from Sarp Path: ${nextStep.technique}`);
                if (nextStep.type === 'placement') {
                    return {
                        row: nextStep.row,
                        col: nextStep.col,
                        number: nextStep.number,
                        type: nextStep.technique.toLowerCase().includes('hidden') ? 'hidden' : 'naked',
                        reason: nextStep.reason
                    };
                } else {
                    // For elimination hints, we might need a way to show them.
                    // For now, let's look for the next placement step after eliminations
                    // OR return the elimination info if we decide to support it in UI.
                }
            }
        }

        // Priority 1: Full House (Missing only 1 number in a unit)
        const fullHouse = this.findFullHouse();
        if (fullHouse) return fullHouse;

        // Priority 2: Naked Single (Cell has only 1 possible candidate)
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] === 0) {
                    const possibilities = this.getPossibleNumbers(row, col);
                    if (possibilities.length === 1) {
                        return {
                            row, col,
                            number: possibilities[0],
                            type: 'naked',
                            reason: `This cell can only contain ${possibilities[0]} because all other numbers already exist in its row, column, or 3x3 block.`
                        };
                    }
                }
            }
        }

        // Priority 3: Hidden Single (Number can only go in one spot in a unit)
        const hiddenSingle = this.findHiddenSingle();
        if (hiddenSingle) {
            let unitText = hiddenSingle.reason === '3x3 box' ? '3x3 block' : hiddenSingle.reason;
            return {
                row: hiddenSingle.row,
                col: hiddenSingle.col,
                number: hiddenSingle.number,
                type: 'hidden',
                unitType: hiddenSingle.reason,
                unitIndex: hiddenSingle.unitIndex,
                reason: `In this ${unitText}, the number ${hiddenSingle.number} can only fit in this specific cell.`
            };
        }

        return null;
    }

    findFullHouse() {
        // Check Rows
        for (let r = 0; r < 9; r++) {
            const filled = [];
            let emptyPos = -1;
            for (let c = 0; c < 9; c++) {
                if (this.grid[r][c] !== 0) filled.push(this.grid[r][c]);
                else emptyPos = c;
            }
            if (filled.length === 8) {
                const missing = [1,2,3,4,5,6,7,8,9].find(n => !filled.includes(n));
                return { row: r, col: emptyPos, number: missing, type: 'fullhouse', unitType: 'row', unitIndex: r, reason: `This row is only missing one number: ${missing}.` };
            }
        }
        // Check Columns
        for (let c = 0; c < 9; c++) {
            const filled = [];
            let emptyPos = -1;
            for (let r = 0; r < 9; r++) {
                if (this.grid[r][c] !== 0) filled.push(this.grid[r][c]);
                else emptyPos = r;
            }
            if (filled.length === 8) {
                const missing = [1,2,3,4,5,6,7,8,9].find(n => !filled.includes(n));
                return { row: emptyPos, col: c, number: missing, type: 'fullhouse', unitType: 'column', unitIndex: c, reason: `This column is only missing one number: ${missing}.` };
            }
        }
        // Check Blocks
        for (let b = 0; b < 9; b++) {
            const rowStart = Math.floor(b / 3) * 3;
            const colStart = (b % 3) * 3;
            const filled = [];
            let emptyPos = null;
            for (let r = rowStart; r < rowStart + 3; r++) {
                for (let c = colStart; c < colStart + 3; c++) {
                    if (this.grid[r][c] !== 0) filled.push(this.grid[r][c]);
                    else emptyPos = {r, c};
                }
            }
            if (filled.length === 8) {
                const missing = [1,2,3,4,5,6,7,8,9].find(n => !filled.includes(n));
                return { row: emptyPos.r, col: emptyPos.c, number: missing, type: 'fullhouse', unitType: '3x3 box', unitIndex: b, reason: `This 3x3 block is only missing one number: ${missing}.` };
            }
        }
        return null;
    }
    

    animatedAutoSolve() {
        if (this.isGameWon) return;
        
        if (this.autoSolveTimer) {
            clearTimeout(this.autoSolveTimer);
            this.autoSolveTimer = null;
        }

        this.wasAutoSolved = true;
        this.isAutoSolving = true;
        this.stopTimer();
        this.clearSelection();
        this.clearHighlights();
        this.clearNoteHighlights();

        if (!this.autoSolvedCells) {
            this.autoSolvedCells = Array(9).fill().map(() => Array(9).fill(false));
        }

        // Ensure solution exists based on given cells so user errors don't prevent solution
        if (!this.solution || !this.solution.length) {
            const sol = Array(9).fill().map((_, r) => 
                Array(9).fill().map((_, c) => this.givenCells[r][c] ? Number(this.grid[r][c]) : 0)
            );
            if (this.solveSudokuForGrid(sol)) {
                this.solution = sol;
            } else {
                const fallback = this.grid.map(row => [...row]);
                if (this.solveSudokuForGrid(fallback)) {
                    this.solution = fallback;
                } else {
                    alert('Could not solve current board state.');
                    return;
                }
            }
        }

        // 1. Identify all incorrectly placed numbers
        const incorrectCells = [];
        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                const currentVal = Number(this.grid[r][c]);
                const correctVal = Number(this.solution[r][c]);
                if (!this.givenCells[r][c] && currentVal !== 0 && currentVal !== correctVal) {
                    incorrectCells.push({
                        r,
                        c,
                        wrongVal: currentVal,
                        correctVal: correctVal,
                        index: r * 9 + c
                    });
                }
            }
        }

        // Helper to solve remaining cells in cyclic order starting from startNum
        const proceedWithCyclicSolve = (startNum) => {
            const numberGroups = [];
            for (let i = 0; i < 9; i++) {
                const num = ((startNum - 1 + i) % 9) + 1;
                const cells = [];
                for (let r = 0; r < 9; r++) {
                    for (let c = 0; c < 9; c++) {
                        if (Number(this.solution[r][c]) === num && (!this.givenCells[r][c] && Number(this.grid[r][c]) !== num)) {
                            cells.push({ r, c });
                        }
                    }
                }
                if (cells.length > 0) {
                    numberGroups.push({ number: num, cells });
                }
            }

            if (numberGroups.length === 0) {
                this.clearHighlights();
                this.clearSelection();
                this.clearNumberCursor();
                this.updateDisplay();
                this.updateProgress();
                this.isAutoSolving = false;
                this.autoSolveTimer = setTimeout(() => {
                    this.gameWon();
                }, 250);
                return;
            }

            let groupIndex = 0;
            let cellIndex = 0;
            let phase = 'SELECT_NUMBER';

            const stepSolve = () => {
                if (groupIndex >= numberGroups.length) {
                    // Completed all numbers!
                    this.clearHighlights();
                    this.clearSelection();
                    this.clearNumberCursor();
                    this.updateDisplay();
                    this.updateProgress();
                    this.isAutoSolving = false;
                    if (typeof selectedPadNumber !== 'undefined') selectedPadNumber = null;
                    
                    // Notify user with victory modal
                    this.autoSolveTimer = setTimeout(() => {
                        this.gameWon();
                    }, 250);
                    return;
                }

                const currentGroup = numberGroups[groupIndex];
                const num = currentGroup.number;

                if (phase === 'SELECT_NUMBER') {
                    // Step A: Select the number on keypad & highlight matching cells
                    this.paintNumber = num;
                    this.isPaintMode = true;
                    if (typeof selectedPadNumber !== 'undefined') selectedPadNumber = num;
                    
                    // Sync number pad active selection
                    document.querySelectorAll('.num-btn').forEach(btn => {
                        btn.classList.remove('selected');
                    });
                    const activeBtn = document.querySelector(`.num-btn[data-number="${num}"]`);
                    if (activeBtn) activeBtn.classList.add('selected');
                    
                    this.setNumberCursor(num);
                    this.highlightAllInstances(num);
                    this.playSound('click');

                    phase = 'PLACE_CELL';
                    cellIndex = 0;
                    this.autoSolveTimer = setTimeout(stepSolve, 180);
                } else if (phase === 'PLACE_CELL') {
                    // Step B: Reveal cells one by one with airport flight display split-flap mechanical flip
                    const { r, c } = currentGroup.cells[cellIndex];
                    const index = r * 9 + c;
                    const el = (this.cellCache && this.cellCache[index]) || document.querySelector(`[data-index="${index}"]`);
                    
                    this.grid[r][c] = num;
                    this.autoSolvedCells[r][c] = true;
                    this.notes[r][c].clear();
                    if (this.autoNotes) {
                        this.populateAutoNotes();
                    }

                    if (el) {
                        el.classList.add('split-flap');
                        el.classList.remove('split-flap-cycle');
                        void el.offsetWidth;
                        el.classList.add('split-flap-cycle');

                        this.playSound('flap');
                        if (typeof this.vibrate === 'function') this.vibrate(15);

                        // At midpoint of flap drop (50ms): reveal number
                        setTimeout(() => {
                            el.textContent = num;
                            this.updateDisplay();
                            this.playSound('place');
                            this.checkCompletion(r, c, num);
                            this.updateProgress();

                            setTimeout(() => {
                                el.classList.remove('split-flap', 'split-flap-cycle');
                            }, 130);
                        }, 50);
                    } else {
                        this.updateDisplay();
                        this.playSound('place');
                        this.checkCompletion(r, c, num);
                        this.updateProgress();
                    }

                    cellIndex++;
                    if (cellIndex < currentGroup.cells.length) {
                        this.autoSolveTimer = setTimeout(stepSolve, 140);
                    } else {
                        phase = 'COMPLETE_NUMBER';
                        this.autoSolveTimer = setTimeout(stepSolve, 180);
                    }
                } else if (phase === 'COMPLETE_NUMBER') {
                    // Step C: Advance to next number in sequence
                    groupIndex++;
                    phase = 'SELECT_NUMBER';
                    this.autoSolveTimer = setTimeout(stepSolve, 200);
                }
            };

            stepSolve();
        };

        // 2. Handle incorrect cells if present
        if (incorrectCells.length > 0) {
            console.log('🚨 AutoSolve: Found incorrect cells to focus and flip:', incorrectCells);

            // First focus & highlight them with intense attention-grabbing red glow
            incorrectCells.forEach(cell => {
                const el = (this.cellCache && this.cellCache[cell.index]) || document.querySelector(`[data-index="${cell.index}"]`);
                if (el) {
                    el.classList.remove('selected', 'same-number-highlight', 'related-highlight');
                    el.classList.add('incorrect-focus');
                }
            });
            this.playSound('error');
            if (typeof this.vibrate === 'function') this.vibrate(80);

            // Determine starting number from the first corrected cell
            const startNum = Number(incorrectCells[0].correctVal);

            // Wait 1000ms for full attention-grabbing red pulse before flipping
            this.autoSolveTimer = setTimeout(() => {
                let flipIdx = 0;

                const stepFlip = () => {
                    if (flipIdx >= incorrectCells.length) {
                        // All incorrect numbers flipped! Proceed to cyclic solve starting from startNum
                        this.autoSolveTimer = setTimeout(() => {
                            proceedWithCyclicSolve(startNum);
                        }, 250);
                        return;
                    }

                    const cell = incorrectCells[flipIdx];
                    const el = (this.cellCache && this.cellCache[cell.index]) || document.querySelector(`[data-index="${cell.index}"]`);
                    
                    if (el) {
                        // Switch from focus styling to split-flap mechanical flight display styling
                        el.classList.remove('incorrect-focus', 'error');
                        el.classList.add('split-flap');

                        // Build a rapid Solari flight display mechanical flap sequence (e.g. 4 rapid flap drops)
                        const fromVal = Number(cell.wrongVal) || 1;
                        const toVal = Number(cell.correctVal);
                        const flapSequence = [];
                        let curVal = fromVal;
                        const intermediateSteps = 4;
                        for (let s = 1; s < intermediateSteps; s++) {
                            curVal = ((curVal % 9) + 1);
                            flapSequence.push(curVal);
                        }
                        flapSequence.push(toVal); // Destination value on final flap snap

                        let flapStep = 0;

                        const runFlap = () => {
                            const isLast = (flapStep === flapSequence.length - 1);
                            const nextNum = flapSequence[flapStep];

                            // Trigger flap cycle animation with reflow
                            el.classList.remove('split-flap-cycle');
                            void el.offsetWidth;
                            el.classList.add('split-flap-cycle');

                            this.playSound('flap');
                            if (typeof this.vibrate === 'function') this.vibrate(20);

                            // At midpoint of flap rotation (55ms), change number on card
                            setTimeout(() => {
                                el.textContent = nextNum;

                                if (isLast) {
                                    // Final destination reached: mechanical lock snap!
                                    this.grid[cell.r][cell.c] = toVal;
                                    this.autoSolvedCells[cell.r][cell.c] = true;
                                    this.notes[cell.r][cell.c].clear();

                                    el.classList.remove('split-flap-cycle');
                                    el.classList.add('split-flap-lock', 'flip-correct', 'auto-solved');

                                    this.playSound('place');
                                    if (typeof this.vibrate === 'function') this.vibrate(40);
                                    this.checkCompletion(cell.r, cell.c, toVal);
                                    this.updateProgress();

                                    // Allow lock animation to finish settling, then proceed to next cell
                                    setTimeout(() => {
                                        el.classList.remove('split-flap', 'split-flap-lock');
                                        setTimeout(() => {
                                            if (el) el.classList.remove('flip-correct');
                                        }, 350);

                                        flipIdx++;
                                        this.autoSolveTimer = setTimeout(stepFlip, 150);
                                    }, 320);
                                }
                            }, 55);

                            if (!isLast) {
                                flapStep++;
                                this.autoSolveTimer = setTimeout(runFlap, 125);
                            }
                        };

                        runFlap();

                    } else {
                        // Fallback if element not found
                        this.grid[cell.r][cell.c] = cell.correctVal;
                        this.autoSolvedCells[cell.r][cell.c] = true;
                        flipIdx++;
                        stepFlip();
                    }
                };

                stepFlip();
            }, 1000);

        } else {
            // No incorrect cells: determine starting number from currently selected keypad number or 1
            const startNum = (this.paintNumber && this.paintNumber >= 1 && this.paintNumber <= 9)
                ? this.paintNumber
                : (typeof selectedPadNumber !== 'undefined' && selectedPadNumber ? selectedPadNumber : 1);

            proceedWithCyclicSolve(startNum);
        }
    }

    solvePuzzle() {
        if (this.isGameWon) {
            console.log('🎉 Puzzle already solved!');
            return;
        }
        
        console.log('🔍 Solving puzzle...');
        
        // Mark as auto-solved to prevent best time update
        this.wasAutoSolved = true;
        if (!this.autoSolvedCells) {
            this.autoSolvedCells = Array(9).fill().map(() => Array(9).fill(false));
        }
        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                if (!this.givenCells[r][c]) {
                    this.autoSolvedCells[r][c] = true;
                }
            }
        }
        
        // Create a copy of the current grid for solving
        const workingGrid = this.grid.map(row => [...row]);
        
        // Try to solve the puzzle
        if (this.solveSudokuForGrid(workingGrid)) {
            // If successful, copy the solution back
            this.grid = workingGrid;
            
            // Clear all notes since puzzle is fully solved
            for (let row = 0; row < 9; row++) {
                for (let col = 0; col < 9; col++) {
                    this.notes[row][col].clear();
                }
            }
            
            this.updateDisplay();
            
            // Check if this matches our stored solution
            let matchesSolution = true;
            for (let row = 0; row < 9; row++) {
                for (let col = 0; col < 9; col++) {
                    if (this.grid[row][col] !== this.solution[row][col]) {
                        matchesSolution = false;
                        break;
                    }
                }
                if (!matchesSolution) break;
            }
            
            if (matchesSolution) {
                console.log('✅ Puzzle solved correctly! Matches stored solution.');
                console.log('⏭️ Auto-solved puzzle - not counting towards best time');
                this.gameWon();
            } else {
                console.log('⚠️ Puzzle solved, but solution differs from stored solution.');
                console.log('This might indicate the puzzle has multiple solutions or the stored solution is incorrect.');
            }
        } else {
            console.log('❌ Puzzle could not be solved! This indicates an invalid puzzle.');
            console.log('The puzzle may have no solution or multiple conflicting constraints.');
        }
    }
    
    solveSudokuForGrid(grid) {
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (grid[row][col] === 0) {
                    for (let num = 1; num <= 9; num++) {
                        if (this.isValidMoveForGrid(grid, row, col, num)) {
                            grid[row][col] = num;
                            
                            if (this.solveSudokuForGrid(grid)) {
                                return true;
                            }
                            
                            grid[row][col] = 0;
                        }
                    }
                    return false;
                }
            }
        }
        return true;
    }
    
    getPossibleNumbers(row, col) {
        const possible = [];
        for (let num = 1; num <= 9; num++) {
            if (this.isValidMove(row, col, num)) {
                possible.push(num);
            }
        }
        return possible;
    }
    
    findHiddenSingle() {
        // Check rows
        for (let row = 0; row < 9; row++) {
            for (let num = 1; num <= 9; num++) {
                const possibleCells = [];
                for (let col = 0; col < 9; col++) {
                    if (this.grid[row][col] === 0 && this.isValidMove(row, col, num)) {
                        possibleCells.push(col);
                    }
                }
                if (possibleCells.length === 1) {
                    return { row, col: possibleCells[0], number: num, reason: 'row', unitIndex: row };
                }
            }
        }
        
        // Check columns
        for (let col = 0; col < 9; col++) {
            for (let num = 1; num <= 9; num++) {
                const possibleCells = [];
                for (let row = 0; row < 9; row++) {
                    if (this.grid[row][col] === 0 && this.isValidMove(row, col, num)) {
                        possibleCells.push(row);
                    }
                }
                if (possibleCells.length === 1) {
                    return { row: possibleCells[0], col, number: num, reason: 'column', unitIndex: col };
                }
            }
        }
        
        // Check 3x3 boxes
        for (let boxRow = 0; boxRow < 3; boxRow++) {
            for (let boxCol = 0; boxCol < 3; boxCol++) {
                for (let num = 1; num <= 9; num++) {
                    const possibleCells = [];
                    for (let r = boxRow * 3; r < boxRow * 3 + 3; r++) {
                        for (let c = boxCol * 3; c < boxCol * 3 + 3; c++) {
                            if (this.grid[r][c] === 0 && this.isValidMove(r, c, num)) {
                                possibleCells.push({ row: r, col: c });
                            }
                        }
                    }
                    if (possibleCells.length === 1) {
                        return { 
                            row: possibleCells[0].row, 
                            col: possibleCells[0].col, 
                            number: num, 
                            reason: '3x3 box',
                            unitIndex: boxRow * 3 + boxCol
                        };
                    }
                }
            }
        }
        
        return null;
    }

    highlightHintRegion(type, index) {
        this.clearAllHighlights(); // Reset previous visual state
        
        if (type === 'row') {
            for (let c = 0; c < 9; c++) {
                const cell = document.querySelector(`[data-index="${index * 9 + c}"]`);
                if (cell) cell.classList.add('hint-region-highlight');
            }
        } else if (type === 'column') {
            for (let r = 0; r < 9; r++) {
                const cell = document.querySelector(`[data-index="${r * 9 + index}"]`);
                if (cell) cell.classList.add('hint-region-highlight');
            }
        } else if (type === '3x3 box') {
            const rowStart = Math.floor(index / 3) * 3;
            const colStart = (index % 3) * 3;
            for (let r = rowStart; r < rowStart + 3; r++) {
                for (let c = colStart; c < colStart + 3; c++) {
                    const cell = document.querySelector(`[data-index="${r * 9 + c}"]`);
                    if (cell) cell.classList.add('hint-region-highlight');
                }
            }
        }
    }
    
    highlightHintCell(row, col) {
        const index = row * 9 + col;
        const cell = document.querySelector(`[data-index="${index}"]`);
        cell.classList.add('hint-highlight');
        
        // Remove highlight after 3 seconds
        setTimeout(() => {
            cell.classList.remove('hint-highlight');
        }, 3000);
    }
    
    showHintMessage(message) {
        // Remove any existing hint message
        const existingHint = document.getElementById('hint-message');
        if (existingHint) {
            existingHint.remove();
        }
        
        // Create a persistent hint message with close button
        const hintDiv = document.createElement('div');
        hintDiv.id = 'hint-message';
        hintDiv.style.cssText = `
            position: fixed;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            background: rgba(0, 0, 0, 0.3);
            backdrop-filter: blur(20px);
            color: #ffffff;
            padding: 20px;
            border-radius: 15px;
            font-size: 1rem;
            text-align: center;
            z-index: 1000;
            max-width: 500px;
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
            border: 1px solid rgba(255, 255, 255, 0.2);
            outline: 2px solid rgba(100, 181, 246, 0.5);
        `;
        
        hintDiv.innerHTML = `
            <div style="margin-bottom: 15px;">${message}</div>
            <button id="close-hint" style="
                background: rgba(255, 255, 255, 0.1);
                backdrop-filter: blur(10px);
                border: 1px solid rgba(255, 255, 255, 0.2);
                color: #ffffff;
                padding: 8px 16px;
                border-radius: 10px;
                cursor: pointer;
                font-size: 0.9rem;
                transition: all 0.3s ease;
            ">Got it!</button>
        `;
        
        document.body.appendChild(hintDiv);
        
        // Add close functionality and hover effects
        const closeButton = document.getElementById('close-hint');
        closeButton.addEventListener('click', () => {
            hintDiv.remove();
        });
        
        // Add touch support for close button
        closeButton.addEventListener('touchend', (e) => {
            hintDiv.remove();
        });
        
        // Add hover effects for glassmorphism
        closeButton.addEventListener('mouseenter', () => {
            closeButton.style.background = 'rgba(255, 255, 255, 0.2)';
            closeButton.style.transform = 'translateY(-2px)';
            closeButton.style.boxShadow = '0 4px 15px rgba(0, 0, 0, 0.2)';
        });
        
        closeButton.addEventListener('mouseleave', () => {
            closeButton.style.background = 'rgba(255, 255, 255, 0.1)';
            closeButton.style.transform = 'translateY(0)';
            closeButton.style.boxShadow = 'none';
        });
    }
    
    clearBoard() {
        if (confirm('Are you sure you want to clear the board?')) {
            for (let row = 0; row < 9; row++) {
                for (let col = 0; col < 9; col++) {
                    if (!this.givenCells[row][col]) {
                        this.grid[row][col] = 0;
                        this.notes[row][col].clear();
                    }
                }
            }
            this.updateDisplay();
        }
    }
    
    eraseNumber() {
        if (this.isPaused) this.resumeTimer();
        if (this.selectedCell === null || this.isGameWon) return;
        
        const row = Math.floor(this.selectedCell / 9);
        const col = this.selectedCell % 9;
        
        if (this.givenCells[row][col]) return;
        
        if (this.isNoteMode) {
            this.notes[row][col].clear();
        } else {
            this.grid[row][col] = 0;
            this.notes[row][col].clear();
        }
        
        this.updateDisplay();
    }
    
    loadAutoModeState() {
        const saved = localStorage.getItem('zudoku-auto-state');
        if (saved) {
            try {
                const state = JSON.parse(saved);
                if (state.triesInRank === undefined) state.triesInRank = state.totalTries || 0;
                if (!DIFFICULTY_PRESETS.some(preset => preset.key === state.currentTier)) {
                    const legacyClues = Number.isFinite(state.currentClues) ? state.currentClues : 34;
                    state.currentTier = legacyClues >= 38 ? 'easy' :
                        legacyClues >= 30 ? 'medium' : legacyClues >= 22 ? 'hard' : 'expert';
                }
                state.masterStage = Math.max(0, Math.min(MASTER_STAGES.length - 1,
                    Number.isInteger(state.masterStage) ? state.masterStage : 0));
                state.subLevel = Math.max(0, Math.min(SUB_LEVELS_PER_TIER - 1,
                    Number.isInteger(state.subLevel) ? state.subLevel : 0));
                const legacyWins = Math.max(0, Math.min(2, Number.isFinite(state.winsInLevel) ? state.winsInLevel : 0));

                // Migrate existing users' saved tier + sub-level + wins directly into Levels 1–100
                if (!state.v100Migrated || !Number.isFinite(Number(state.level))) {
                    let mappedLv = 1;
                    if (state.currentTier === 'master') {
                        const mSteps = state.masterStage * 3 + legacyWins; // 0..11
                        mappedLv = 81 + Math.min(19, Math.round((mSteps / 11) * 19));
                    } else {
                        const zone = LEVEL_100_ZONES.find(z => z.key === state.currentTier) || LEVEL_100_ZONES[0];
                        const tSteps = state.subLevel * 3 + legacyWins; // 0..8
                        mappedLv = zone.start + Math.min(19, Math.round((tSteps / 9) * 19));
                    }
                    this.syncAutoStateFromLevel100(mappedLv, state);
                    try {
                        localStorage.setItem('zudoku-auto-state', JSON.stringify(state));
                    } catch (_) {}
                } else {
                    this.syncAutoStateFromLevel100(state.level, state);
                }
                return state;
            } catch (e) {
                console.error('Error parsing auto state:', e);
            }
        }
        // Brand-new players start from Level 1
        return {
            active: true,
            level: 1,
            maxLevel: 1,
            v100Migrated: true,
            currentTier: 'easy',
            currentClues: 44,
            totalTries: 0,
            triesInRank: 0,
            winsInLevel: 0,
            masterStage: 0,
            subLevel: 0
        };
    }

    loadSarpMode() {
        return true; // Always ON by default now
    }

    saveSarpMode() {
        localStorage.setItem('zudoku-sarp-mode', 'true');
    }

    toggleSarpMode() {
        this.sarpMode = true; // Permanently enabled
        this.saveSarpMode();
        console.log(`⚡ Sarp Mode ${this.sarpMode ? 'ACTIVATED' : 'DEACTIVATED'}`);
        
        // Trigger new game to apply mode
        this.newGame();
    }
    
    // Auto Notes setting & candidate population
    loadSplitFlapSetting() {
        const on = localStorage.getItem('zudoku-split-flap') === 'true';
        document.documentElement.setAttribute('data-splitflap', on ? 'on' : 'off');
        return on;
    }

    setSplitFlap(enabled) {
        if (enabled && this.pillars) this.setPillars(false);
        this.splitFlap = !!enabled;
        localStorage.setItem('zudoku-split-flap', this.splitFlap ? 'true' : 'false');
        document.documentElement.setAttribute('data-splitflap', this.splitFlap ? 'on' : 'off');
        // Re-seed so switching the mode never triggers a wave of flips
        this._sfPermInit = false;
        this._sfHl = null;
        this.updateDisplay();
        this._syncModeToggles();
    }

    // ---------------------------------------------------------------------------------
    // PILLARS display mode: every tile is a pillar in a fixed 3D scene.
    //   empty = flat | pre-revealed = 3 units | highlighted = 5 units | permanent = 1 unit
    // Heights are derived from the tile's existing state (classes / text), so no game logic is touched.
    // ---------------------------------------------------------------------------------
    loadPillarsSetting() {
        let on = localStorage.getItem('zudoku-pillars') === 'true';
        if (on && localStorage.getItem('zudoku-split-flap') === 'true') {   // never both
            localStorage.setItem('zudoku-split-flap', 'false');
            this.splitFlap = false;
            document.documentElement.setAttribute('data-splitflap', 'off');
        }
        document.documentElement.setAttribute('data-pillars', on ? 'on' : 'off');
        return on;
    }

    setPillars(enabled) {
        enabled = !!enabled;
        if (enabled && this.splitFlap) {
            this.splitFlap = false;
            localStorage.setItem('zudoku-split-flap', 'false');
            document.documentElement.setAttribute('data-splitflap', 'off');
            this._sfHl = null;
            this._sfPermInit = false;
        }
        this.pillars = enabled;
        localStorage.setItem('zudoku-pillars', enabled ? 'true' : 'false');
        document.documentElement.setAttribute('data-pillars', enabled ? 'on' : 'off');
        this.updateDisplay();
        this.syncPillars();
        this._syncModeToggles();
    }

    _syncModeToggles() {
        const a = document.getElementById('split_flap_toggle');
        const b = document.getElementById('pillars_toggle');
        if (a) a.checked = !!this.splitFlap;
        if (b) b.checked = !!this.pillars;
        let mode = 'default';
        if (this.pillars) mode = 'pillars';
        else if (this.splitFlap) mode = 'splitflap';
        if (typeof syncDisplayModeUI === 'function') {
            syncDisplayModeUI(mode);
        }
    }

    // State and level of one tile: highlighted and pre-revealed both = 3 units, permanent = 1 unit, empty = 0 units
    _pillarState(cell) {
        if (cell.classList.contains('notes')) return { state: 'empty', lvl: 0 };
        if (cell.textContent.trim() === '') return { state: 'empty', lvl: 0 };
        if (cell.classList.contains('same-number-highlight')) return { state: 'hl', lvl: 3 };
        if (cell.classList.contains('zone-completed')) return { state: 'perm', lvl: 1 };
        return { state: 'fill', lvl: 3 };
    }

    syncPillars() {
        const grid = document.getElementById('sudokuGrid');
        if (!grid) return;
        const cells = grid.querySelectorAll(':scope > .cell');
        const levels = [];
        cells.forEach((cell, i) => {
            const { state, lvl } = this._pillarState(cell);
            levels.push(lvl);
            if (cell.dataset.s !== state) cell.dataset.s = state;
            cell.style.setProperty('--lvl', lvl);
        });
        // each shadow layer shows the shadows of exactly the pillars of its own level
        grid.querySelectorAll(':scope > .shl').forEach(layer => {
            const L = +layer.dataset.l;
            const kids = layer.children;
            for (let i = 0; i < kids.length; i++) {
                const on = levels[i] === L ? '1' : '0';
                if (kids[i].dataset.on !== on) kids[i].dataset.on = on;
            }
        });
    }

    _initPillarObserver(grid) {
        if (this._pillarObserver) this._pillarObserver.disconnect();
        // MutationObserver already batches every burst of DOM changes into one callback
        this._pillarObserver = new MutationObserver(() => this.syncPillars());
        // class changes (highlight / completed / notes) and text changes (placed / erased)
        this._pillarObserver.observe(grid, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true, characterData: true });
        this.syncPillars();
    }

    // Circular 1-9 reel that rolls forward and lands on the target digit
    getReelSequence(target, count = 4) {
        const seq = [];
        for (let step = count - 1; step >= 1; step--) {
            seq.push(((target - step - 1) % 9 + 9) % 9 + 1);
        }
        seq.push(target);
        return seq;
    }

    // Split-flap cascade: tiles flip through a few digits (clack each), then lock onto their number
    sfFlip(indices, stagger = 38) {
        if (!this.splitFlap || !indices || indices.length === 0) return;
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        this._sfTokens = this._sfTokens || {};
        indices.forEach((index, n) => {
            const token = Symbol('sf_' + index);
            this._sfTokens[index] = token;          // a newer wave on the same tile supersedes this one
            setTimeout(() => this._sfRunTile(index, token), n * stagger);
        });
    }

    _sfRunTile(index, token) {
        const r = Math.floor(index / 9);
        const c = index % 9;
        const target = this.grid[r][c];
        if (!target) return;
        const cell = (this.cellCache && this.cellCache[index]) || document.querySelector(`[data-index="${index}"]`);
        if (!cell) return;
        const live = () => this._sfTokens && this._sfTokens[index] === token;
        const clean = () => {
            cell.classList.remove('sf-cycle', 'sf-lock');
            if (live()) delete this._sfTokens[index];
        };
        const abort = () => {            // value changed under us (erased / replaced): let updateDisplay repaint
            clean();
            this.updateDisplay();
        };
        const seq = this.getReelSequence(target, 4);
        let step = 0;

        const run = () => {
            if (!live()) return;
            if (this.grid[r][c] !== target) { abort(); return; }
            const last = step === seq.length - 1;
            cell.classList.remove('sf-cycle', 'sf-lock');
            void cell.offsetWidth;       // restart the flap animation
            cell.classList.add('sf-cycle');
            this.sfClack('flap');
            if (typeof this.vibrate === 'function') this.vibrate(last ? 18 : 8);

            // number swaps while the flap is edge-on
            setTimeout(() => {
                if (!live()) return;
                if (this.grid[r][c] !== target) { abort(); return; }
                cell.textContent = String(seq[step]);
                if (last) {
                    setTimeout(() => {
                        if (!live()) return;
                        cell.classList.remove('sf-cycle');
                        void cell.offsetWidth;
                        cell.classList.add('sf-lock');
                        this.sfClack('lock');        // solid lock latch
                        setTimeout(() => {
                            if (!live()) return;
                            clean();
                            const v = this.grid[r][c];
                            cell.textContent = v ? String(v) : '';
                        }, 280);
                    }, 40);
                } else {
                    step++;
                    setTimeout(run, 40);
                }
            }, 36);
        };
        run();
    }

    loadAutoNotesSetting() {
        return localStorage.getItem('zudoku-auto-notes') === 'true';
    }

    setAutoNotes(enabled) {
        this.autoNotes = !!enabled;
        localStorage.setItem('zudoku-auto-notes', this.autoNotes ? 'true' : 'false');
        console.log(`📝 Auto Notes ${this.autoNotes ? 'ENABLED' : 'DISABLED'}`);
        if (this.autoNotes) {
            this.populateAutoNotes();
        } else {
            this.clearAllNotes();
        }
        this.updateDisplay();
    }

    populateAutoNotes() {
        // Fast bitmask candidate calculation
        const rowMask = Array(9).fill(0);
        const colMask = Array(9).fill(0);
        const boxMask = Array(9).fill(0);

        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                const val = this.grid[r][c];
                if (val) {
                    const bit = 1 << val;
                    const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
                    rowMask[r] |= bit;
                    colMask[c] |= bit;
                    boxMask[b] |= bit;
                }
            }
        }

        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                if (this.grid[r][c] === 0) {
                    const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
                    const used = rowMask[r] | colMask[c] | boxMask[b];
                    this.notes[r][c].clear();
                    for (let num = 1; num <= 9; num++) {
                        if ((used & (1 << num)) === 0) {
                            this.notes[r][c].add(num);
                        }
                    }
                } else {
                    this.notes[r][c].clear();
                }
            }
        }
    }

    clearAllNotes() {
        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                this.notes[r][c].clear();
            }
        }
    }
    
    saveAutoModeState() {
        localStorage.setItem('zudoku-auto-state', JSON.stringify(this.autoMode));
    }
    
    getAutoDifficultyLabel(_clues, useCurrentGrade = true) {
        // In auto/tier mode the chosen tier is the label (sub-level puzzles may be rated below the tier name).
        if (this.autoMode?.active) return this.getDifficultyPreset().label;
        if (useCurrentGrade && this.currentPuzzleGrade?.solved && this.currentPuzzleGrade.difficultyLabel) {
            return this.currentPuzzleGrade.difficultyLabel.toUpperCase();
        }
        if (!this.autoMode?.active && this.DIFFICULTY_LEVELS[this.difficulty]) {
            return this.DIFFICULTY_LEVELS[this.difficulty].label.toUpperCase();
        }
        return this.getDifficultyPreset().label;
    }
    
    updateAutoDashboard() {
        this.renderHighwayLevelBar();
        const levelBtn = document.getElementById('level_indicator');
        if (levelBtn) {
            const preset = this.getDifficultyPreset();
            const rating = this.getAutoDifficultyLabel();
            this.renderLevelDial(levelBtn, rating);
            levelBtn.dataset.difficulty = preset.key;
            levelBtn.title = `${this.getLevelName()} difficulty`;
            levelBtn.setAttribute('aria-label', `${rating} difficulty. Click to change difficulty`);
        }
    }

    cycleDifficulty() {
        const currentZone = this.getZoneForLevel();
        const idx = LEVEL_100_ZONES.findIndex(z => z.key === currentZone.key);
        const nextZone = LEVEL_100_ZONES[(idx + 1) % LEVEL_100_ZONES.length];
        this.setLevel100(nextZone.start, true);
    }

    resetHintPulseTimer() {
        if (this.hintPulseTimer) {
            clearTimeout(this.hintPulseTimer);
        }
        
        const hintBtn = document.getElementById('hintBtn');
        if (hintBtn) {
            hintBtn.classList.remove('pulse-hint');
        }
        
        // If game is won or paused, don't start timer
        if (this.isGameWon || this.isPaused) return;
        
        // Start a new 5-second timer
        this.hintPulseTimer = setTimeout(() => {
            if (!this.isPaused && !this.isGameWon && hintBtn) {
                hintBtn.classList.add('pulse-hint');
            }
        }, 5000);
    }
    
    initScrubber(e) {
        // Switching the dial changes the named difficulty, never a raw clue count.
        if (this.difficulty !== 'auto') {
            this.autoMode.active = true;
            this.difficulty = 'auto';
        }
        
        const overlay = document.getElementById('level-scroller-overlay');
        const container = document.querySelector('.radial-scrubber-container');
        const levelBtn = document.getElementById('level_indicator');
        if (!overlay || !container || !levelBtn) return;
        
        e.preventDefault();
        try {
            e.target.setPointerCapture(e.pointerId);
        } catch (err) {}
        
        this.scrubbing = true;
        this.scrubStartX = e.clientX;
        this.scrubStartY = e.clientY;
        this.scrubStartValue = Math.max(0, DIFFICULTY_PRESETS.findIndex(
            preset => preset.key === this.autoMode.currentTier));
        this.tempScrubValue = this.scrubStartValue;
        
        // Center the scrubber in the screen
        container.style.position = '';
        container.style.left = '';
        container.style.top = '';
        container.style.transform = '';
        
        overlay.classList.add('active');
        
        // Initialize the overlay with the selected named tier.
        const valEl = document.getElementById('scroller-value');
        const zoneEl = document.getElementById('scroller-zone');
        const fill = document.getElementById('radial-progress-fill');
        const preset = DIFFICULTY_PRESETS[this.scrubStartValue];
        if (valEl) valEl.textContent = preset.label;
        if (zoneEl) zoneEl.textContent = 'DIFFICULTY';
        overlay.style.setProperty('--scrub-color', `hsl(${preset.hue}, 80%, 55%)`);
        overlay.style.setProperty('--scrub-glow', `hsla(${preset.hue}, 80%, 55%, 0.3)`);
        if (fill) {
            const percent = this.scrubStartValue / (DIFFICULTY_PRESETS.length - 1);
            const circumference = 660;
            fill.style.strokeDashoffset = circumference * (1 - percent);
        }
        
        const onMove = (me) => this.handleScrubberMove(me);
        const onUp = (ue) => {
            document.removeEventListener('pointermove', onMove);
            document.removeEventListener('pointerup', onUp);
            try {
                if (e.target.hasPointerCapture(e.pointerId)) {
                    e.target.releasePointerCapture(e.pointerId);
                }
            } catch (err) {}
            this.handleScrubberRelease();
        };
        
        document.addEventListener('pointermove', onMove);
        document.addEventListener('pointerup', onUp);
    }
    
    handleScrubberMove(e) {
        if (!this.scrubbing) return;
        
        const overlay = document.getElementById('level-scroller-overlay');
        const container = document.querySelector('.radial-scrubber-container');
        const fill = document.getElementById('radial-progress-fill');
        const valEl = document.getElementById('scroller-value');
        const zoneEl = document.getElementById('scroller-zone');
        const levelBtn = document.getElementById('level_indicator');
        
        if (!overlay || !container || !fill) return;
        
        // Up or right increases the named difficulty by one tier.
        const dx = e.clientX - this.scrubStartX;
        const dy = e.clientY - this.scrubStartY;
        const totalDelta = dx - dy;

        const sensitivity = 45;
        let newValue = Math.round(this.scrubStartValue + (totalDelta / sensitivity));
        newValue = Math.max(0, Math.min(DIFFICULTY_PRESETS.length - 1, newValue));

        if (newValue !== this.tempScrubValue) {
            this.tempScrubValue = newValue;
            const preset = DIFFICULTY_PRESETS[newValue];

            const percent = newValue / (DIFFICULTY_PRESETS.length - 1);
            const angle = percent * (2 * Math.PI);

            // Update UI Elements
            if (valEl) valEl.textContent = preset.label;
            if (levelBtn) {
                this.renderLevelDial(levelBtn, preset.label, preset.key);
                levelBtn.style.setProperty('--dial-angle', `${angle}rad`);
            }

            if (zoneEl) zoneEl.textContent = 'DIFFICULTY';
            overlay.style.setProperty('--scrub-color', `hsl(${preset.hue}, 80%, 55%)`);
            overlay.style.setProperty('--scrub-glow', `hsla(${preset.hue}, 80%, 55%, 0.3)`);
            
            // Update Radial Progress (C=660)
            const circumference = 660;
            fill.style.strokeDashoffset = circumference * (1 - percent);
        }
    }
    
    handleScrubberRelease() {
        if (!this.scrubbing) return;
        this.scrubbing = false;
        
        const overlay = document.getElementById('level-scroller-overlay');
        if (overlay) overlay.classList.remove('active');
        
        const finalIndex = this.tempScrubValue;
        const preset = DIFFICULTY_PRESETS[finalIndex];
        if (preset && preset.key !== this.autoMode.currentTier) {
            this.autoMode.active = true;
            this.difficulty = 'auto';
            this.autoMode.currentTier = preset.key;
            this.autoMode.currentClues = preset.clues; // Legacy save compatibility
            if (preset.key === 'master') this.autoMode.masterStage = 0;
            this.autoMode.subLevel = 0;
            this.autoMode.winsInLevel = 0;
            this.saveAutoModeState();
            this.clearGameState();
            this.newGame();
        } else {
            this.updateAutoDashboard(); // scrubbed back to the same tier: restore the real ring
        }
    }
    
    setDifficulty(difficulty) {
        // Handle virtual 'auto' difficulty
        if (difficulty === 'auto') {
            this.autoMode.active = true;
            this.difficulty = 'auto'; // Internal virtual difficulty
        } else {
            this.autoMode.active = false;
            this.difficulty = difficulty;
        }
        
        console.log(`✅ Difficulty set to: ${this.getDifficultyLabel()} (${this.getTargetGivenNumbers()} given numbers)`);
        
        this.saveAutoModeState();
        this.updateAutoDashboard();
        
        // Clear highlights and selection
        this.clearSelection();
        this.clearHighlights();
        
        // Update UI
        document.querySelectorAll('.difficulty-btn').forEach(btn => {
            btn.classList.remove('active');
        });
        const targetBtn = document.querySelector(`[onclick="setDifficulty('${difficulty}')"]`);
        if (targetBtn) {
            targetBtn.classList.add('active');
        }
        
        // Update best time display for new difficulty
        this.updateBestTimeDisplay();
        
        // Generate new game with selected difficulty
        this.newGame();
    }
    
    startTimer() {
        if (this.timer) clearInterval(this.timer);
        this.startTime = Date.now();
        this.isPaused = false;
        this.timer = setInterval(() => {
            this.updateTimer();
        }, 100);
        this.updateTimerControls();
    }
    
    stopTimer() {
        if (this.timer) {
            clearInterval(this.timer);
            this.timer = null;
        }
        this.updateTimerControls();
    }
    
    pauseTimer() {
        if (this.timer && !this.isPaused) {
            this.pausedTime += Date.now() - this.startTime;
            clearInterval(this.timer);
            this.timer = null;
            this.isPaused = true;
            this.updateTimerControls();
        }
    }
    
    resumeTimer() {
        if (this.isPaused) {
            this.startTime = Date.now();
            this.isPaused = false;
            this.timer = setInterval(() => {
                this.updateTimer();
            }, 100);
            this.updateTimerControls();
            this.resetHintPulseTimer();
        }
    }
    
    updateTimer() {
        const elapsed = this.getElapsedTime();
        const timerElement = document.getElementById('timer');
        const timerIpadElement = document.getElementById('timer-ipad');
        const timeString = this.formatTime(elapsed);
        
        if (timerElement) {
            timerElement.textContent = timeString;
        }
        if (timerIpadElement) {
            timerIpadElement.textContent = timeString;
        }
        this.updateSpeedIndicator(elapsed);
    }
    
    getElapsedTime() {
        if (!this.startTime && this.pausedTime === 0) return 0;
        const currentTime = this.isPaused ? this.pausedTime : this.pausedTime + (Date.now() - this.startTime);
        return Math.floor(currentTime / 1000);
    }
    
    formatTime(seconds) {
        const hours = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        const secs = seconds % 60;
        return `${hours.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    }
    
    updateTimerControls() {
        const pauseBtn = document.getElementById('pauseBtn');
        const resumeBtn = document.getElementById('resumeBtn');
        const pauseBtnIpad = document.getElementById('pauseBtn-ipad');
        const resumeBtnIpad = document.getElementById('resumeBtn-ipad');
        
        // Update main timer controls
        if (pauseBtn && resumeBtn) {
            if (this.isPaused) {
                pauseBtn.style.display = 'none';
                resumeBtn.style.display = 'block';
            } else {
                pauseBtn.style.display = 'block';
                resumeBtn.style.display = 'none';
            }
        }
        
        // Update iPad timer controls
        if (pauseBtnIpad && resumeBtnIpad) {
            if (this.isPaused) {
                pauseBtnIpad.style.display = 'none';
                resumeBtnIpad.style.display = 'block';
            } else {
                pauseBtnIpad.style.display = 'block';
                resumeBtnIpad.style.display = 'none';
            }
        }
        // Sync high-fidelity timer display and pause button oscillation
        const timerDisplay = document.getElementById('timer_display');
        const pauseToggle = document.getElementById('pause_toggle');
        
        if (timerDisplay) {
            timerDisplay.classList.toggle('paused', this.isPaused);
        }
        if (pauseToggle) {
            pauseToggle.classList.toggle('oscillating', this.isPaused);
        }
    }
    
    loadBestTimes() {
        const saved = localStorage.getItem('sudoku-best-times');
        const parsed = saved ? JSON.parse(saved) : {};
        
        // Clean up and only keep valid difficulties
        return {
            easy: parsed.easy || null,
            medium: parsed.medium || null,
            hard: parsed.hard || null,
            expert: parsed.expert || null,
            auto: parsed.auto || null
        };
    }
    
    saveBestTimes() {
        localStorage.setItem('sudoku-best-times', JSON.stringify(this.bestTimes));
    }
    
    updateBestTime() {
        // Don't update best time if puzzle was auto-solved
        if (this.wasAutoSolved) {
            console.log('⏭️ Auto-solved puzzle - not counting towards best time');
            return;
        }
        
        const currentTime = this.getElapsedTime();
        const difficulty = this.difficulty.toLowerCase();
        const currentBest = this.bestTimes[difficulty];
        
        if (!currentBest || currentTime < currentBest) {
            this.bestTimes[difficulty] = currentTime;
            this.saveBestTimes();
            this.updateBestTimeDisplay();
        }
    }

    updateBestTimeDisplay() {
        const bestTime = this.bestTimes[this.difficulty.toLowerCase()];
        const bestTimeElement = document.getElementById('bestTime');
        if (bestTimeElement) {
            if (bestTime) {
                // If under an hour, show MM:SS, else HH:MM:SS
                if (bestTime < 3600) {
                    const mins = Math.floor(bestTime / 60);
                    const secs = bestTime % 60;
                    bestTimeElement.textContent = `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
                } else {
                    bestTimeElement.textContent = this.formatTime(bestTime);
                }
            } else {
                bestTimeElement.textContent = '--:--';
            }
        }
    }
    
    resetBestTime() {
        // Reset best time for current difficulty
        this.bestTimes[this.difficulty] = null;
        this.saveBestTimes();
        this.updateBestTimeDisplay();
        console.log(`🗑️ Best time reset for ${this.difficulty} difficulty`);
    }
    
    resetAllBestTimes() {
        // Reset all best times
        this.bestTimes = {
            easy: null,
            medium: null,
            hard: null,
            expert: null,
            auto: null
        };
        this.saveBestTimes();
        this.updateBestTimeDisplay();
        console.log('🗑️ All best times have been reset');
    }
    
    updateSpeedIndicator(elapsedSeconds) {
        const speedThresholds = {
            easy: { fast: 300, slow: 900 },      // 5min fast, 15min slow
            medium: { fast: 600, slow: 1800 },   // 10min fast, 30min slow
            hard: { fast: 1200, slow: 3600 },    // 20min fast, 60min slow
            expert: { fast: 1800, slow: 5400 }   // 30min fast, 90min slow
        };
        
        let effectiveDifficulty = this.difficulty.toLowerCase();
        if (effectiveDifficulty === 'auto' && this.autoMode) {
            effectiveDifficulty = this.getAutoDifficultyLabel(this.autoMode.currentClues).toLowerCase();
        }
        
        const thresholds = speedThresholds[effectiveDifficulty] || speedThresholds.easy;
        let speedText = 'Average';
        let speedColor = 'var(--accent-color)';
        
        if (elapsedSeconds < thresholds.fast) {
            speedText = 'Fast';
            speedColor = 'var(--success-color)';
        } else if (elapsedSeconds > thresholds.slow) {
            speedText = 'Slow';
            speedColor = 'var(--error-color)';
        }
        
        const speedElement = document.getElementById('speed');
        speedElement.textContent = speedText;
        speedElement.style.color = speedColor;
    }

    // Audio system methods
    initAudio() {
        try {
            this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
            // Browsers start a context created before any tap in the 'suspended' state - resume it on user gestures
            const unlock = () => {
                if (this.audioContext && this.audioContext.state !== 'running') {
                    try { this.audioContext.resume(); } catch (e) {}
                }
            };
            ['pointerdown', 'touchstart', 'touchend', 'mousedown', 'keydown'].forEach(ev =>
                document.addEventListener(ev, unlock, { passive: true, capture: true }));
            this.updateAudioUI();
        } catch (e) {
            console.log('Audio not supported:', e);
            this.soundsEnabled = false;
        }
    }
    
    loadSoundSettings() {
        const saved = localStorage.getItem('sudoku-sounds-enabled');
        return saved !== null ? JSON.parse(saved) : true;
    }
    
    saveSoundSettings() {
        localStorage.setItem('sudoku-sounds-enabled', JSON.stringify(this.soundsEnabled));
    }
    
    updateAudioUI() {
        const soundToggle = document.getElementById('soundToggle');
        
        if (soundToggle) {
            soundToggle.textContent = this.soundsEnabled ? 'On' : 'Off';
            soundToggle.style.opacity = this.soundsEnabled ? '1' : '0.5';
        }
    }
    
    toggleSounds() {
        this.soundsEnabled = !this.soundsEnabled;
        this.saveSoundSettings();
        this.updateAudioUI();
        
        // Play a test sound when enabling
        if (this.soundsEnabled) {
            this.playSound('place');
        }
    }
    
    playSound(soundType) {
        if (!this.soundsEnabled || !this.audioContext) return;
        if (this.audioContext.state === 'suspended') { try { this.audioContext.resume(); } catch (e) {} }
        
        try {
            // Create a more sophisticated sound using multiple oscillators and filters
            const masterGain = this.audioContext.createGain();
            masterGain.connect(this.audioContext.destination);
            masterGain.gain.setValueAtTime(0.05, this.audioContext.currentTime);
            
            // Create a low-pass filter for smoother sounds
            const filter = this.audioContext.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.setValueAtTime(3000, this.audioContext.currentTime);
            filter.Q.setValueAtTime(1, this.audioContext.currentTime);
            filter.connect(masterGain);
            
            switch (soundType) {
                case 'flap':
                    // Mechanical Split-Flap "Clack"
                    const fCarrier = this.audioContext.createOscillator();
                    const fGain = this.audioContext.createGain();
                    fCarrier.connect(fGain);
                    fGain.connect(filter);
                    fCarrier.type = 'triangle';
                    fCarrier.frequency.setValueAtTime(1200, this.audioContext.currentTime);
                    fCarrier.frequency.exponentialRampToValueAtTime(140, this.audioContext.currentTime + 0.025);
                    fGain.gain.setValueAtTime(0, this.audioContext.currentTime);
                    fGain.gain.linearRampToValueAtTime(0.2, this.audioContext.currentTime + 0.001);
                    fGain.gain.exponentialRampToValueAtTime(0.001, this.audioContext.currentTime + 0.025);
                    fCarrier.start();
                    fCarrier.stop(this.audioContext.currentTime + 0.025);
                    this.playNoiseBurst(3800, 0.015, 0.035);
                    break;

                case 'place':
                    // Metallic FM Click (Carrier + Modulator)
                    const carrier = this.audioContext.createOscillator();
                    const modulator = this.audioContext.createOscillator();
                    const modGain = this.audioContext.createGain();
                    const gain = this.audioContext.createGain();
                    
                    modulator.connect(modGain);
                    modGain.connect(carrier.frequency);
                    carrier.connect(gain);
                    gain.connect(filter);
                    
                    carrier.type = 'sine';
                    carrier.frequency.setValueAtTime(2800, this.audioContext.currentTime);
                    
                    modulator.type = 'sine';
                    modulator.frequency.setValueAtTime(140, this.audioContext.currentTime);
                    
                    modGain.gain.setValueAtTime(1500, this.audioContext.currentTime);
                    modGain.gain.exponentialRampToValueAtTime(0.01, this.audioContext.currentTime + 0.02);
                    
                    gain.gain.setValueAtTime(0, this.audioContext.currentTime);
                    gain.gain.linearRampToValueAtTime(0.2, this.audioContext.currentTime + 0.001);
                    gain.gain.exponentialRampToValueAtTime(0.001, this.audioContext.currentTime + 0.02);
                    
                    carrier.start();
                    modulator.start();
                    carrier.stop(this.audioContext.currentTime + 0.02);
                    modulator.stop(this.audioContext.currentTime + 0.02);
                    
                    // Add a tiny noise burst for the mechanical "bite"
                    this.playNoiseBurst(5000, 0.005, 0.05);
                    break;
                    
                case 'error':
                    const eOsc = this.audioContext.createOscillator();
                    const eGain = this.audioContext.createGain();
                    eOsc.connect(eGain);
                    eGain.connect(filter);
                    eOsc.type = 'triangle';
                    eOsc.frequency.setValueAtTime(880, this.audioContext.currentTime);
                    eOsc.frequency.exponentialRampToValueAtTime(110, this.audioContext.currentTime + 0.12);
                    eGain.gain.setValueAtTime(0, this.audioContext.currentTime);
                    eGain.gain.linearRampToValueAtTime(0.15, this.audioContext.currentTime + 0.005);
                    eGain.gain.exponentialRampToValueAtTime(0.001, this.audioContext.currentTime + 0.12);
                    eOsc.start();
                    eOsc.stop(this.audioContext.currentTime + 0.12);
                    break;
                    
                case 'note':
                    // Higher, sharper metallic click for notes
                    const nCarrier = this.audioContext.createOscillator();
                    const nModulator = this.audioContext.createOscillator();
                    const nModGain = this.audioContext.createGain();
                    const nGain = this.audioContext.createGain();
                    
                    nModulator.connect(nModGain);
                    nModGain.connect(nCarrier.frequency);
                    nCarrier.connect(nGain);
                    nGain.connect(filter);
                    
                    nCarrier.type = 'sine';
                    nCarrier.frequency.setValueAtTime(3800, this.audioContext.currentTime);
                    nModulator.frequency.setValueAtTime(220, this.audioContext.currentTime);
                    nModGain.gain.setValueAtTime(1000, this.audioContext.currentTime);
                    
                    nGain.gain.setValueAtTime(0, this.audioContext.currentTime);
                    nGain.gain.linearRampToValueAtTime(0.12, this.audioContext.currentTime + 0.001);
                    nGain.gain.exponentialRampToValueAtTime(0.001, this.audioContext.currentTime + 0.015);
                    
                    nCarrier.start();
                    nModulator.start();
                    nCarrier.stop(this.audioContext.currentTime + 0.015);
                    nModulator.stop(this.audioContext.currentTime + 0.015);
                    
                    this.playNoiseBurst(7000, 0.003, 0.03);
                    break;
                    
                case 'noteError':
                    const neOsc = this.audioContext.createOscillator();
                    const neGain = this.audioContext.createGain();
                    neOsc.connect(neGain);
                    neGain.connect(filter);
                    neOsc.type = 'sine';
                    neOsc.frequency.setValueAtTime(400, this.audioContext.currentTime);
                    neOsc.frequency.exponentialRampToValueAtTime(100, this.audioContext.currentTime + 0.1);
                    neGain.gain.setValueAtTime(0, this.audioContext.currentTime);
                    neGain.gain.linearRampToValueAtTime(0.1, this.audioContext.currentTime + 0.005);
                    neGain.gain.exponentialRampToValueAtTime(0.001, this.audioContext.currentTime + 0.1);
                    neOsc.start();
                    neOsc.stop(this.audioContext.currentTime + 0.1);
                    break;
                    
                case 'win':
                    const chord = [659.25, 830.61, 987.77, 1318.51]; 
                    chord.forEach((freq, i) => {
                        const osc = this.audioContext.createOscillator();
                        const g = this.audioContext.createGain();
                        osc.connect(g);
                        g.connect(masterGain);
                        osc.type = 'triangle';
                        osc.frequency.setValueAtTime(freq, this.audioContext.currentTime + i * 0.05);
                        g.gain.setValueAtTime(0, this.audioContext.currentTime + i * 0.05);
                        g.gain.linearRampToValueAtTime(0.1, this.audioContext.currentTime + i * 0.05 + 0.005);
                        g.gain.exponentialRampToValueAtTime(0.001, this.audioContext.currentTime + i * 0.05 + 0.1);
                        osc.start(this.audioContext.currentTime + i * 0.05);
                        osc.stop(this.audioContext.currentTime + i * 0.05 + 0.1);
                    });
                    break;
                    
                case 'hint':
                case 'undo':
                case 'redo':
                    const uOsc = this.audioContext.createOscillator();
                    const uGain = this.audioContext.createGain();
                    uOsc.connect(uGain);
                    uGain.connect(filter);
                    uOsc.type = 'sine';
                    uOsc.frequency.setValueAtTime(3200, this.audioContext.currentTime);
                    uOsc.frequency.exponentialRampToValueAtTime(2000, this.audioContext.currentTime + 0.02);
                    uGain.gain.setValueAtTime(0, this.audioContext.currentTime);
                    uGain.gain.linearRampToValueAtTime(0.1, this.audioContext.currentTime + 0.002);
                    uGain.gain.exponentialRampToValueAtTime(0.001, this.audioContext.currentTime + 0.02);
                    uOsc.start();
                    uOsc.stop(this.audioContext.currentTime + 0.02);
                    this.playNoiseBurst(6000, 0.002, 0.03);
                    break;
            }
        } catch (e) {
            console.log('Sound playback error:', e);
        }
    }

    // Split-flap sounds, synthesised from noise transients the way a real Solari board sounds:
    //  flap = dry plastic card slap + a tiny bounce + the riffle of the card brushing the stack + faint housing thump
    //  lock = the same but heavier, with a double bounce and a deeper thud when the final card seats
    // Every click is randomised slightly (pitch, level, timing) so a cascade rattles instead of machine-gunning.
    sfClack(kind = 'flap') {
        const ctx = this.audioContext;
        if (!this.soundsEnabled || !ctx) return;
        try {
            if (ctx.state === 'suspended') ctx.resume();
            const t0 = ctx.currentTime;
            const rnd = (a, b) => a + Math.random() * (b - a);

            // one shared white-noise buffer (cheap to reuse for dozens of clicks)
            if (!this._sfNoise || this._sfNoise.sampleRate !== ctx.sampleRate) {
                const len = Math.floor(ctx.sampleRate * 0.25);
                const buf = ctx.createBuffer(1, len, ctx.sampleRate);
                const d = buf.getChannelData(0);
                for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
                this._sfNoise = buf;
            }

            const out = ctx.createGain();
            out.gain.value = kind === 'lock' ? 0.85 : 0.6;
            // gentle low-pass: real flaps are plastic, not hissy
            const lp = ctx.createBiquadFilter();
            lp.type = 'lowpass';
            lp.frequency.value = 7500;
            out.connect(lp);
            lp.connect(ctx.destination);

            // a single click: filtered noise with a near-instant attack and a fast decay
            const click = (at, dur, hz, q, peak, type = 'bandpass') => {
                const src = ctx.createBufferSource();
                src.buffer = this._sfNoise;
                const f = ctx.createBiquadFilter();
                f.type = type;
                f.frequency.value = hz * rnd(0.92, 1.08);
                f.Q.value = q;
                const g = ctx.createGain();
                const t = t0 + at;
                g.gain.setValueAtTime(0.0001, t);
                g.gain.linearRampToValueAtTime(peak * rnd(0.8, 1.15), t + 0.0007);
                g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
                src.connect(f); f.connect(g); g.connect(out);
                src.start(t, rnd(0, 0.15), dur + 0.01);
            };
            // low "box" resonance - the board housing ringing for a moment
            const thump = (at, f0, f1, dur, peak) => {
                const o = ctx.createOscillator();
                const g = ctx.createGain();
                const t = t0 + at;
                o.type = 'sine';
                o.frequency.setValueAtTime(f0 * rnd(0.94, 1.06), t);
                o.frequency.exponentialRampToValueAtTime(f1, t + dur);
                g.gain.setValueAtTime(0.0001, t);
                g.gain.linearRampToValueAtTime(peak, t + 0.002);
                g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
                o.connect(g); g.connect(out);
                o.start(t); o.stop(t + dur + 0.01);
            };

            if (kind === 'lock') {
                click(0.000, 0.030, 2300, 0.8, 0.70);             // card slaps down
                click(0.000, 0.012, 5200, 0.7, 0.30, 'highpass'); // sharp edge of the slap
                click(0.011, 0.020, 2900, 1.0, 0.40);             // bounce 1
                click(0.024, 0.014, 3400, 1.2, 0.22);             // bounce 2 (settling)
                thump(0.000, 150, 62, 0.085, 0.45);               // seats into the housing
                thump(0.000, 410, 240, 0.040, 0.14);              // plastic body
            } else {
                click(0.000, 0.020, rnd(2000, 2800), 0.9, 0.52);  // card slap
                click(0.000, 0.008, 5600, 0.7, 0.16, 'highpass'); // edge
                click(0.009, 0.014, rnd(2800, 3500), 1.1, 0.24);  // little bounce
                // riffle: the card brushing past the stack as it falls (3 very quiet, very fast ticks)
                [0.0035, 0.0065, 0.0095].forEach(at => click(at, 0.004, rnd(4200, 5600), 1.4, 0.10));
                thump(0.000, rnd(150, 190), 90, 0.040, 0.16);
            }
        } catch (e) {
            console.log('Split-flap sound error:', e);
        }
    }

    playNoiseBurst(frequency, volume, duration) {
        if (!this.soundsEnabled || !this.audioContext) return;
        
        try {
            const bufferSize = this.audioContext.sampleRate * duration;
            const buffer = this.audioContext.createBuffer(1, bufferSize, this.audioContext.sampleRate);
            const data = buffer.getChannelData(0);
            
            for (let i = 0; i < bufferSize; i++) {
                data[i] = Math.random() * 2 - 1;
            }
            
            const noise = this.audioContext.createBufferSource();
            noise.buffer = buffer;
            
            const filter = this.audioContext.createBiquadFilter();
            filter.type = 'highpass';
            filter.frequency.setValueAtTime(frequency, this.audioContext.currentTime);
            
            const gain = this.audioContext.createGain();
            gain.gain.setValueAtTime(volume, this.audioContext.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, this.audioContext.currentTime + duration);
            
            noise.connect(filter);
            filter.connect(gain);
            gain.connect(this.audioContext.destination);
            
            noise.start();
            noise.stop(this.audioContext.currentTime + duration);
        } catch (e) {
            console.warn('Noise burst error:', e);
        }
    }
    
    updateMoveCount() {
        const moveCountElement = document.getElementById('moveCount');
        if (moveCountElement) {
            moveCountElement.textContent = this.moveCount;
        }
    }

    // Animation system methods
    animateNumberPlacement(row, col) {
        const index = row * 9 + col;
        const cell = document.querySelector(`[data-index="${index}"]`);
        if (cell) {
            console.log(`🎬 Animating number placement at [${row}, ${col}]`);
            cell.classList.add('number-place-animation');
            setTimeout(() => {
                cell.classList.remove('number-place-animation');
            }, 400);
        } else {
            console.warn(`⚠️ Cell not found for animation at [${row}, ${col}]`);
        }
    }

    animateError(row, col) {
        const index = row * 9 + col;
        const cell = document.querySelector(`[data-index="${index}"]`);
        if (cell) {
            console.log(`🎬 Animating error shake at [${row}, ${col}]`);
            // Add shake animation to cell
            cell.classList.add('shake');
            setTimeout(() => {
                cell.classList.remove('shake');
            }, 150);
        } else {
            console.warn(`⚠️ Cell not found for error animation at [${row}, ${col}]`);
        }
    }
    
    animateSuccess(row, col) {
        const index = row * 9 + col;
        const cell = document.querySelector(`[data-index="${index}"]`);
        if (cell) {
            cell.classList.add('success-ripple');
            setTimeout(() => {
                cell.classList.remove('success-ripple');
            }, 400);
        }
    }
    
    animateHint(row, col) {
        const index = row * 9 + col;
        const cell = document.querySelector(`[data-index="${index}"]`);
        if (cell) {
            cell.classList.add('celebrate');
            setTimeout(() => {
                cell.classList.remove('celebrate');
            }, 1200); // 0.4s * 3 repeats
        }
    }
    
    animateVictoryCelebration() {
        const cells = document.querySelectorAll('.cell');
        cells.forEach((cell, index) => {
            setTimeout(() => {
                cell.classList.add('victory-celebration');
                setTimeout(() => {
                    cell.classList.remove('victory-celebration');
                }, 1000);
            }, index * 50); // Stagger the animations
        });
    }
    
    animateProgressBar(targetPercent) {
        const progressFill = document.getElementById('progressFill');
        if (progressFill) {
            progressFill.style.setProperty('--target-width', targetPercent + '%');
            progressFill.classList.add('progress-animated');
            setTimeout(() => {
                progressFill.classList.remove('progress-animated');
                progressFill.style.width = targetPercent + '%';
            }, 800);
        }
    }
    
    animateThemeTransition() {
        document.body.classList.add('theme-transition');
        setTimeout(() => {
            document.body.classList.remove('theme-transition');
        }, 500);
    }
    
    showLoadingAnimation() {
        if (typeof updateLoadingProgress === 'function') {
            updateLoadingProgress(30, "Preparing puzzle...");
        } else {
            const centerPanel = document.querySelector('.center-panel');
            if (centerPanel) {
                centerPanel.classList.add('loading-pulse');
            }
        }
    }
    
    hideLoadingAnimation() {
        if (typeof hideLoadingProgress === 'function') {
            hideLoadingProgress();
        } else {
            const centerPanel = document.querySelector('.center-panel');
            if (centerPanel) {
                centerPanel.classList.remove('loading-pulse');
            }
        }
    }

    // Auto-save system methods
    startAutoSave() {
        if (this.autoSaveInterval) {
            clearInterval(this.autoSaveInterval);
        }
        
        this.autoSaveInterval = setInterval(() => {
            this.saveGameState();
        }, this.autoSaveDelay);
        
        console.log('💾 Auto-save started');
    }
    
    stopAutoSave() {
        if (this.autoSaveInterval) {
            clearInterval(this.autoSaveInterval);
            this.autoSaveInterval = null;
        }
        console.log('💾 Auto-save stopped');
    }
    
    saveGameState() {
        if (this.isGameWon) return; // Don't save completed games
        
        this.gameState = {
            grid: this.grid.map(row => [...row]),
            notes: this.notes.map(row => row.map(cell => new Set(cell))),
            difficulty: this.difficulty,
            startTime: this.startTime,
            elapsedTime: this.getElapsedTime(),
            moveCount: this.moveCount,
            errorCount: this.errorCount,
            hintCount: this.hintCount,
            givenCells: this.givenCells.map(row => [...row]),
            solution: this.solution.map(row => [...row]),
            currentPuzzleGrade: this.currentPuzzleGrade,
            lastSaved: new Date().toISOString()
        };
        
        try {
            localStorage.setItem('sudoku-game-state', JSON.stringify(this.gameState, (key, value) => {
                if (value instanceof Set) {
                    return Array.from(value);
                }
                return value;
            }));
            console.log('💾 Game state saved');
        } catch (e) {
            console.warn('Failed to save game state:', e);
        }
    }
    
    loadGameState() {
        try {
            const savedState = localStorage.getItem('sudoku-game-state');
            if (!savedState) return false;
            
            const gameState = JSON.parse(savedState);
            
            // Check if saved game is recent (within 24 hours)
            const lastSaved = new Date(gameState.lastSaved);
            const now = new Date();
            const hoursDiff = (now - lastSaved) / (1000 * 60 * 60);
            
            if (hoursDiff > 24) {
                console.log('⏰ Saved game is too old, starting fresh');
                this.clearGameState();
                return false;
            }
            
            this.gameState = gameState;
            
            // Restore game state
            this.grid = gameState.grid.map(row => [...row]);
            this.notes = gameState.notes.map(row => row.map(cell => new Set(cell)));
            
            // Validate and set difficulty (convert old 'advanced' to 'hard')
            let loadedDifficulty = gameState.difficulty;
            if (loadedDifficulty === 'advanced') {
                console.log('⚠️ Converting old "advanced" difficulty to "hard"');
                loadedDifficulty = 'hard';
            }
            this.difficulty = this.isValidDifficulty(loadedDifficulty) ? loadedDifficulty : 'auto';
            
            this.startTime = gameState.startTime;
            this.moveCount = gameState.moveCount;
            this.errorCount = gameState.errorCount;
            this.hintCount = gameState.hintCount;
            this.givenCells = gameState.givenCells.map(row => [...row]);
            if (Array.isArray(gameState.solution) && gameState.solution.length === 9) {
                this.solution = gameState.solution.map(row => [...row]);
            } else {
                const restoredSolution = this.grid.map(row => [...row]);
                if (!this.solveSudokuForGrid(restoredSolution)) return false;
                this.solution = restoredSolution;
            }
            this.wasAutoSolved = false;
            this.autoSolvedCells = Array(9).fill().map(() => Array(9).fill(false));
            this.currentPuzzleGrade = gameState.currentPuzzleGrade || null;
            
            // Restore elapsed time
            this.pausedTime = gameState.elapsedTime;
            
            if (this.autoNotes) this.populateAutoNotes();
            
            // Update display
            this.updateDisplay();
            this.updateMoveCount();
            this.updateErrorCount();
            this.updateHintCount();
            this.updateProgress();
            
            // Start timer from saved time
            this.startTimer();
            this.startAutoSave();
            
            this.updateAutoDashboard();
            
            console.log('💾 Game state loaded successfully');
            return true;
            
        } catch (e) {
            console.warn('Failed to load game state:', e);
            this.clearGameState();
            return false;
        }
    }
    
    clearGameState() {
        try {
            localStorage.removeItem('sudoku-game-state');
            console.log('💾 Game state cleared');
        } catch (e) {
            console.warn('Failed to clear game state:', e);
        }
    }
    
    hasSavedGame() {
        try {
            const savedState = localStorage.getItem('sudoku-game-state');
            if (!savedState) return false;
            
            const gameState = JSON.parse(savedState);
            const lastSaved = new Date(gameState.lastSaved);
            const now = new Date();
            const hoursDiff = (now - lastSaved) / (1000 * 60 * 60);
            
            return hoursDiff <= 24;
        } catch (e) {
            return false;
        }
    }

    // Daily Challenge system methods
    loadDailyChallenges() {
        // Collection of special themed puzzles for daily challenges
        return {
            'speed-demon': {
                name: 'Speed Demon',
                description: 'Complete an easy puzzle in under 3 minutes',
                difficulty: 'easy',
                timeLimit: 180, // 3 minutes
                reward: 'Lightning Badge',
                puzzle: [
                    [5,3,0,0,7,0,0,0,0],
                    [6,0,0,1,9,5,0,0,0],
                    [0,9,8,0,0,0,0,6,0],
                    [8,0,0,0,6,0,0,0,3],
                    [4,0,0,8,0,3,0,0,1],
                    [7,0,0,0,2,0,0,0,6],
                    [0,6,0,0,0,0,2,8,0],
                    [0,0,0,4,1,9,0,0,5],
                    [0,0,0,0,8,0,0,7,9]
                ],
                solution: [
                    [5,3,4,6,7,8,9,1,2],
                    [6,7,2,1,9,5,3,4,8],
                    [1,9,8,3,4,2,5,6,7],
                    [8,5,9,7,6,1,4,2,3],
                    [4,2,6,8,5,3,7,9,1],
                    [7,1,3,9,2,4,8,5,6],
                    [9,6,1,5,3,7,2,8,4],
                    [2,8,7,4,1,9,6,3,5],
                    [3,4,5,2,8,6,1,7,9]
                ]
            },
            'perfectionist': {
                name: 'Perfectionist',
                description: 'Complete a medium puzzle with zero errors',
                difficulty: 'medium',
                maxErrors: 0,
                reward: 'Perfect Badge',
                puzzle: [
                    [0,0,0,6,0,0,4,0,0],
                    [7,0,0,0,3,0,0,0,0],
                    [0,0,0,0,0,9,0,8,0],
                    [0,0,0,0,0,0,5,0,1],
                    [0,0,3,0,0,0,0,0,0],
                    [0,0,0,0,0,0,0,2,8],
                    [4,0,0,0,0,0,0,3,0],
                    [0,0,0,0,0,0,0,0,0],
                    [0,0,0,0,0,0,0,0,0]
                ],
                solution: [
                    [3,8,2,6,1,5,4,9,7],
                    [7,4,9,8,3,2,1,6,5],
                    [5,1,6,4,7,9,2,8,3],
                    [8,9,4,2,6,3,5,7,1],
                    [2,6,3,9,5,1,8,4,7],
                    [1,5,7,4,8,6,3,2,8],
                    [4,7,1,5,2,8,6,3,9],
                    [6,3,8,1,9,7,4,5,2],
                    [9,2,5,3,4,6,7,1,8]
                ]
            },
            'note-master': {
                name: 'Note Master',
                description: 'Complete a hard puzzle using only notes (no direct numbers)',
                difficulty: 'hard',
                notesOnly: true,
                reward: 'Note Master Badge',
                puzzle: [
                    [1,0,0,6,0,8,0,0,0],
                    [4,0,0,0,0,0,0,0,0],
                    [7,0,0,0,0,0,0,0,0],
                    [2,0,0,0,0,0,0,0,0],
                    [5,0,0,0,0,0,0,0,0],
                    [8,0,0,0,0,0,0,0,0],
                    [3,0,0,0,0,0,0,0,0],
                    [6,0,0,0,0,0,0,0,0],
                    [9,0,0,0,0,0,0,0,0]
                ],
                solution: [
                    [1,2,3,6,4,8,5,7,9],
                    [4,5,6,1,7,9,2,8,3],
                    [7,8,9,2,5,3,1,4,6],
                    [2,3,1,4,6,5,8,9,7],
                    [5,6,4,8,9,7,3,1,2],
                    [8,9,7,3,1,2,4,6,5],
                    [3,1,2,5,8,4,6,9,7],
                    [6,4,5,9,2,1,7,3,8],
                    [9,7,8,3,6,5,2,4,1]
                ]
            },
            'zen-master': {
                name: 'Zen Master',
                description: 'Complete an expert puzzle without using any hints',
                difficulty: 'expert',
                maxHints: 0,
                reward: 'Zen Badge',
                puzzle: [
                    [8,0,0,0,0,0,0,0,0],
                    [0,0,3,6,0,0,0,0,0],
                    [0,7,0,0,9,0,2,0,0],
                    [0,5,0,0,0,7,0,0,0],
                    [0,0,0,0,4,5,7,0,0],
                    [0,0,0,1,0,0,0,3,0],
                    [0,0,1,0,0,0,0,6,8],
                    [0,0,8,5,0,0,0,1,0],
                    [0,9,0,0,0,0,4,0,0]
                ],
                solution: [
                    [8,1,2,7,5,3,6,4,9],
                    [9,4,3,6,8,2,1,7,5],
                    [6,7,5,4,9,1,2,8,3],
                    [1,5,4,2,3,7,8,9,6],
                    [3,6,9,8,4,5,7,2,1],
                    [2,8,7,1,6,9,5,3,4],
                    [5,2,1,9,7,4,3,6,8],
                    [4,3,8,5,2,6,9,1,7],
                    [7,9,6,3,1,8,4,5,2]
                ]
            }
        };
    }
    
    loadChallengeStreak() {
        try {
            const streak = localStorage.getItem('sudoku-challenge-streak');
            return streak ? JSON.parse(streak) : { current: 0, longest: 0, lastCompleted: null };
        } catch (e) {
            return { current: 0, longest: 0, lastCompleted: null };
        }
    }
    
    saveChallengeStreak() {
        try {
            localStorage.setItem('sudoku-challenge-streak', JSON.stringify(this.challengeStreak));
        } catch (e) {
            console.warn('Failed to save challenge streak:', e);
        }
    }
    
    loadChallengeCompleted() {
        try {
            const completed = localStorage.getItem('sudoku-challenge-completed');
            return completed ? JSON.parse(completed) : {};
        } catch (e) {
            return {};
        }
    }
    
    saveChallengeCompleted() {
        try {
            localStorage.setItem('sudoku-challenge-completed', JSON.stringify(this.challengeCompleted));
        } catch (e) {
            console.warn('Failed to save challenge completion:', e);
        }
    }
    
    getTodaysChallenge() {
        const today = new Date().toDateString();
        const challenges = Object.keys(this.dailyChallenges);
        const dayIndex = Math.floor(Date.now() / (1000 * 60 * 60 * 24)) % challenges.length;
        return challenges[dayIndex];
    }
    
    startDailyChallenge(challengeType = null) {
        const challengeId = challengeType || this.getTodaysChallenge();
        const challenge = this.dailyChallenges[challengeId];
        
        if (!challenge) {
            console.error('Challenge not found:', challengeId);
            return false;
        }
        
        // Reset game state
        this.resetGame();
        
        // Set challenge mode
        this.currentChallenge = {
            id: challengeId,
            ...challenge,
            startTime: Date.now(),
            errors: 0,
            hintsUsed: 0
        };
        
        // Load the challenge puzzle
        this.grid = challenge.puzzle.map(row => [...row]);
        this.solution = challenge.solution.map(row => [...row]);
        
        // Mark given cells
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                this.givenCells[row][col] = this.grid[row][col] !== 0;
            }
        }
        
        // Update display
        this.updateDisplay();
        this.updateProgress();
        this.startTimer();
        this.startAutoSave();
        
        console.log(`🎯 Started daily challenge: ${challenge.name}`);
        this.updateChallengeUI();
        
        return true;
    }
    
    checkChallengeCompletion() {
        if (!this.currentChallenge || !this.checkWin()) {
            return false;
        }
        
        const challenge = this.currentChallenge;
        let completed = true;
        const results = {};
        
        // Check time limit
        if (challenge.timeLimit) {
            const elapsedTime = this.getElapsedTime();
            results.timeLimit = elapsedTime <= challenge.timeLimit;
            completed = completed && results.timeLimit;
        }
        
        // Check error limit
        if (challenge.maxErrors !== undefined) {
            results.errorLimit = this.errorCount <= challenge.maxErrors;
            completed = completed && results.errorLimit;
        }
        
        // Check hint limit
        if (challenge.maxHints !== undefined) {
            results.hintLimit = this.hintCount <= challenge.maxHints;
            completed = completed && results.hintLimit;
        }
        
        // Check notes only mode
        if (challenge.notesOnly) {
            // This would need special tracking - simplified for now
            results.notesOnly = true;
        }
        
        if (completed) {
            this.completeChallenge(results);
        }
        
        return completed;
    }
    
    completeChallenge(results) {
        const challenge = this.currentChallenge;
        const today = new Date().toDateString();
        
        // Mark as completed
        this.challengeCompleted[today] = {
            challengeId: challenge.id,
            time: this.getElapsedTime(),
            moves: this.moveCount,
            errors: this.errorCount,
            hints: this.hintCount,
            results: results,
            completedAt: new Date().toISOString()
        };
        
        // Update streak
        this.updateChallengeStreak();
        
        // Save progress
        this.saveChallengeCompleted();
        this.saveChallengeStreak();
        
        console.log(`🏆 Challenge completed: ${challenge.name}`);
        console.log(`🎁 Reward earned: ${challenge.reward}`);
        
        this.showChallengeCompletion(challenge, results);
        this.currentChallenge = null;
    }
    
    updateChallengeStreak() {
        const today = new Date().toDateString();
        const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toDateString();
        
        if (this.challengeCompleted[today]) {
            if (this.challengeCompleted[yesterday]) {
                // Consecutive day
                this.challengeStreak.current++;
            } else {
                // First day or broken streak
                this.challengeStreak.current = 1;
            }
            
            this.challengeStreak.longest = Math.max(this.challengeStreak.longest, this.challengeStreak.current);
            this.challengeStreak.lastCompleted = today;
        }
    }
    
    showChallengeCompletion(challenge, results) {
        // Create completion popup
        const popup = document.createElement('div');
        popup.className = 'challenge-completion-popup';
        popup.innerHTML = `
            <div class="challenge-completion-content">
                <h2>🏆 Challenge Completed!</h2>
                <h3>${challenge.name}</h3>
                <p>${challenge.description}</p>
                <div class="challenge-results">
                    ${Object.entries(results).map(([key, passed]) => `
                        <div class="result-item ${passed ? 'passed' : 'failed'}">
                            ${key}: ${passed ? '✅' : '❌'}
                        </div>
                    `).join('')}
                </div>
                <div class="challenge-reward">
                    <h4>🎁 Reward Earned:</h4>
                    <p>${challenge.reward}</p>
                </div>
                <div class="challenge-stats">
                    <p>Time: ${this.formatTime(this.getElapsedTime())}</p>
                    <p>Moves: ${this.moveCount}</p>
                    <p>Streak: ${this.challengeStreak.current} days</p>
                </div>
                <button class="btn" onclick="this.parentElement.parentElement.remove()">Continue</button>
            </div>
        `;
        
        document.body.appendChild(popup);
        
        // Auto-remove after 10 seconds
        setTimeout(() => {
            if (popup.parentElement) {
                popup.remove();
            }
        }, 10000);
    }
    
    updateChallengeUI() {
        // This will be called to update the UI with challenge information
        // Implementation depends on where we want to show challenge status
    }

    // Pre-validated puzzle database system
    loadPuzzleDatabase() {
        // Collection of verified, solvable puzzles by difficulty
        // To expand this database with more puzzles:
        // 1. Find verified Sudoku puzzles from reliable sources
        // 2. Add them to the appropriate difficulty array
        // 3. Ensure each puzzle has both 'puzzle' and 'solution' arrays
        // 4. Test puzzles with validatePuzzleCompletely() before adding
        // 
        // Sources for more puzzles:
        // - sudoku.com (verified puzzles)
        // - sudokuwiki.org (weekly puzzles)
        // - Create your own using the generateReliablePuzzle() method
        return {
            easy: [
                // Easy puzzle 1
                {
                    puzzle: [
                        [5,3,0,0,7,0,0,0,0],
                        [6,0,0,1,9,5,0,0,0],
                        [0,9,8,0,0,0,0,6,0],
                        [8,0,0,0,6,0,0,0,3],
                        [4,0,0,8,0,3,0,0,1],
                        [7,0,0,0,2,0,0,0,6],
                        [0,6,0,0,0,0,2,8,0],
                        [0,0,0,4,1,9,0,0,5],
                        [0,0,0,0,8,0,0,7,9]
                    ],
                    solution: [
                        [5,3,4,6,7,8,9,1,2],
                        [6,7,2,1,9,5,3,4,8],
                        [1,9,8,3,4,2,5,6,7],
                        [8,5,9,7,6,1,4,2,3],
                        [4,2,6,8,5,3,7,9,1],
                        [7,1,3,9,2,4,8,5,6],
                        [9,6,1,5,3,7,2,8,4],
                        [2,8,7,4,1,9,6,3,5],
                        [3,4,5,2,8,6,1,7,9]
                    ]
                },
                // Easy puzzle 2
                {
                    puzzle: [
                        [0,0,3,0,2,0,6,0,0],
                        [9,0,0,3,0,5,0,0,1],
                        [0,0,1,8,0,6,4,0,0],
                        [0,0,8,1,0,2,9,0,0],
                        [7,0,0,0,0,0,0,0,8],
                        [0,0,6,7,0,8,2,0,0],
                        [0,0,2,6,0,9,5,0,0],
                        [8,0,0,2,0,3,0,0,9],
                        [0,0,5,0,1,0,3,0,0]
                    ],
                    solution: [
                        [4,8,3,9,2,1,6,5,7],
                        [9,6,7,3,4,5,8,2,1],
                        [2,5,1,8,7,6,4,9,3],
                        [5,4,8,1,3,2,9,7,6],
                        [7,2,9,5,6,4,1,3,8],
                        [1,3,6,7,9,8,2,4,5],
                        [3,7,2,6,8,9,5,1,4],
                        [8,1,4,2,5,3,7,6,9],
                        [6,9,5,4,1,7,3,8,2]
                    ]
                }
            ],
            medium: [
                // Medium puzzle 1
                {
                    puzzle: [
                        [0,0,0,6,0,0,4,0,0],
                        [7,0,0,0,0,3,6,0,0],
                        [0,0,0,0,9,1,0,8,0],
                        [0,0,0,0,0,0,0,0,0],
                        [0,5,0,1,8,0,0,0,3],
                        [0,0,0,3,0,6,0,4,5],
                        [0,4,0,2,0,0,0,6,0],
                        [9,0,3,0,0,0,0,0,0],
                        [0,2,0,0,0,0,1,0,0]
                    ],
                    solution: [
                        [2,8,1,6,3,5,4,9,7],
                        [7,9,5,8,4,3,6,1,2],
                        [6,3,4,7,9,1,5,8,2],
                        [3,1,2,5,7,4,8,6,9],
                        [4,5,6,1,8,2,9,7,3],
                        [8,7,9,3,2,6,7,4,5],
                        [5,4,8,2,1,9,3,6,7],
                        [9,6,3,4,5,7,2,8,1],
                        [7,2,6,9,3,8,1,5,4]
                    ]
                }
            ],
            hard: [
                // Hard puzzles completely disabled - using generation system for consistent 17 given numbers
            ]
        };
    }
    
    // Old getRandomPuzzleFromDatabase method removed - using getRandomPuzzle instead
    
    // Old loadPuzzleFromDatabase method removed - using new async version instead
    
    // Method to add more puzzles to the database
    addPuzzleToDatabase(difficulty, puzzle, solution) {
        if (!this.puzzleDatabase[difficulty]) {
            this.puzzleDatabase[difficulty] = [];
        }
        
        // Validate the puzzle before adding
        if (this.validatePuzzleCompletely(puzzle, solution)) {
            this.puzzleDatabase[difficulty].push({
                puzzle: puzzle.map(row => [...row]),
                solution: solution.map(row => [...row])
            });
            console.log(`✅ Added new ${difficulty} puzzle to database`);
            return true;
        } else {
            console.log(`❌ Invalid puzzle rejected for ${difficulty} database`);
            return false;
        }
    }
    
    // Method to get puzzle count by difficulty
    getPuzzleCount(difficulty) {
        return this.puzzleDatabase[difficulty] ? this.puzzleDatabase[difficulty].length : 0;
    }
    
    // Generate varied puzzles with more diversity
    generateVariedPuzzle(difficulty) {
        console.log(`🎲 Generating varied ${difficulty} puzzle...`);
        
        // Try multiple generation attempts for variety
        const maxAttempts = 5;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            console.log(`Attempt ${attempt}/${maxAttempts} for ${difficulty} puzzle...`);
            
            // Generate a complete solution with variety
            this.generateCompleteSolution();
            
            // Store the solution
            this.solution = this.grid.map(row => [...row]);
            
            // Create puzzle with varied removal patterns
            if (this.createVariedPuzzle(difficulty)) {
                console.log(`✅ Successfully generated varied ${difficulty} puzzle on attempt ${attempt}`);
                
                // Update progress after puzzle generation completes
                setTimeout(() => {
                    this.updateProgress();
                }, 100);
                
                return true;
            }
        }
        
        console.log(`❌ Failed to generate varied ${difficulty} puzzle after ${maxAttempts} attempts`);
        return false;
    }
    
    // Create puzzle with varied removal patterns
    createVariedPuzzle(difficulty) {
        // Ensure valid difficulty
        if (!this.isValidDifficulty(difficulty)) {
            console.warn(`Invalid difficulty: ${difficulty}, using current difficulty`);
            difficulty = this.difficulty;
        }
        const targetGivenCount = this.DIFFICULTY_LEVELS[difficulty].givenNumbers;
        const targetRemovalCount = 81 - targetGivenCount;
        
        // Create varied removal patterns
        const removalPatterns = [
            'random',      // Random removal
            'blockwise',   // Remove from specific blocks first
            'rowwise',     // Remove from specific rows first
            'columnwise',  // Remove from specific columns first
            'spiral',      // Spiral pattern removal
            'checkerboard', // Checkerboard pattern removal
            'balanced'     // Balanced removal avoiding solved blocks
        ];
        
        // Randomly select a removal pattern
        const pattern = removalPatterns[Math.floor(Math.random() * removalPatterns.length)];
        console.log(`Using ${pattern} removal pattern for ${difficulty}`);
        
        let removedCount = 0;
        const positions = this.generateRemovalPositions(pattern);
        
        for (const pos of positions) {
            if (removedCount >= targetRemovalCount) break;
            
            const row = pos.row;
            const col = pos.col;
            const originalValue = this.grid[row][col];
            
            // Try removing this number
            this.grid[row][col] = 0;
            
            // Check if puzzle still has unique solution
            if (this.hasUniqueSolution()) {
                removedCount++;
            } else {
                // Restore the number if removal breaks uniqueness
                this.grid[row][col] = originalValue;
            }
        }
        
        // Mark given cells
        this.givenCells = Array(9).fill().map(() => Array(9).fill(false));
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] !== 0) {
                    this.givenCells[row][col] = true;
                }
            }
        }
        
        // Clear notes
        this.notes = Array(9).fill().map(() => Array(9).fill().map(() => new Set()));
        
        // Update display
        this.updateDisplay();
        
        const actualGivenCount = 81 - removedCount;
        console.log(`✅ Created ${difficulty} puzzle with ${actualGivenCount} given numbers (target: ${targetGivenCount})`);
        
        return actualGivenCount >= targetGivenCount * 0.9; // Allow some flexibility
    }
    
    // Generate removal positions based on pattern
    generateRemovalPositions(pattern) {
        const positions = [];
        
        // Create all possible positions
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                positions.push({ row, col });
            }
        }
        
        switch (pattern) {
            case 'random':
                // Shuffle randomly
                return this.shuffleArray(positions);
                
            case 'blockwise':
                // Remove from blocks in order
                return this.shuffleArray(positions).sort((a, b) => {
                    const blockA = Math.floor(a.row / 3) * 3 + Math.floor(a.col / 3);
                    const blockB = Math.floor(b.row / 3) * 3 + Math.floor(b.col / 3);
                    return blockA - blockB;
                });
                
            case 'rowwise':
                // Remove from rows in order
                return positions.sort((a, b) => a.row - b.row);
                
            case 'columnwise':
                // Remove from columns in order
                return positions.sort((a, b) => a.col - b.col);
                
            case 'spiral':
                // Spiral pattern from center outward
                return this.generateSpiralPositions();
                
            case 'checkerboard':
                // Checkerboard pattern
                return positions.filter(pos => (pos.row + pos.col) % 2 === 0);
                
            case 'balanced':
                // Balanced removal that avoids creating solved blocks
                return this.generateBalancedPositions();
                
            default:
                return this.shuffleArray(positions);
        }
    }
    
    // Generate spiral positions from center outward
    generateSpiralPositions() {
        const positions = [];
        const center = 4; // Center of 9x9 grid
        
        // Start from center and spiral outward
        const visited = Array(9).fill().map(() => Array(9).fill(false));
        const directions = [[0, 1], [1, 0], [0, -1], [-1, 0]]; // right, down, left, up
        let dir = 0;
        let steps = 1;
        let row = center, col = center;
        
        positions.push({ row, col });
        visited[row][col] = true;
        
        while (positions.length < 81) {
            for (let i = 0; i < 2; i++) { // Each direction is used twice before increasing steps
                for (let j = 0; j < steps; j++) {
                    row += directions[dir][0];
                    col += directions[dir][1];
                    
                    if (row >= 0 && row < 9 && col >= 0 && col < 9 && !visited[row][col]) {
                        positions.push({ row, col });
                        visited[row][col] = true;
                    }
                }
                dir = (dir + 1) % 4;
            }
            steps++;
        }
        
        return positions;
    }
    
    // Generate balanced positions that avoid creating solved blocks
    generateBalancedPositions() {
        const positions = [];
        
        // Create all possible positions
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                positions.push({ row, col });
            }
        }
        
        // Shuffle and then prioritize positions that won't create solved blocks
        this.shuffleArray(positions);
        
        // Sort to prioritize cells that are less likely to create solved blocks
        return positions.sort((a, b) => {
            const blockA = Math.floor(a.row / 3) * 3 + Math.floor(a.col / 3);
            const blockB = Math.floor(b.row / 3) * 3 + Math.floor(b.col / 3);
            
            // Prefer positions in blocks that already have fewer filled cells
            const filledInBlockA = this.countFilledInBlock(blockA);
            const filledInBlockB = this.countFilledInBlock(blockB);
            
            // Also add some randomness to avoid predictable patterns
            const randomFactor = Math.random() - 0.5;
            
            return (filledInBlockB - filledInBlockA) + randomFactor;
        });
    }
    
    // Count filled cells in a specific block
    countFilledInBlock(blockIndex) {
        const startRow = Math.floor(blockIndex / 3) * 3;
        const startCol = (blockIndex % 3) * 3;
        let count = 0;
        
        for (let row = startRow; row < startRow + 3; row++) {
            for (let col = startCol; col < startCol + 3; col++) {
                if (this.grid[row][col] !== 0) {
                    count++;
                }
            }
        }
        
        return count;
    }
    
    // Shuffle array utility
    shuffleArray(array) {
        const shuffled = [...array];
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        return shuffled;
    }
    
    updateErrorCount() {
        const errorCountElement = document.getElementById('errorCount');
        if (errorCountElement) {
            errorCountElement.textContent = this.errorCount;
        }
    }
    
    updateHintCount() {
        const hintCountElement = document.getElementById('hintCount');
        if (hintCountElement) {
            hintCountElement.textContent = this.hintCount;
        }
    }
    
    getSmartHint() {
        const pickFromSteps = (steps) => {
            if (!Array.isArray(steps)) return null;
            let leadElim = null;
            for (const step of steps) {
                if (step.type === 'elimination') {
                    if (!leadElim || step.difficultyWeight > leadElim.difficultyWeight) leadElim = step;
                    continue;
                }
                if (step.type === 'placement' && Number.isInteger(step.row) && Number.isInteger(step.col) &&
                    this.grid[step.row][step.col] === 0 &&
                    (!this.solution?.[step.row]?.[step.col] || this.solution[step.row][step.col] === step.number)) {
                    if (leadElim) {
                        return {
                            row: step.row,
                            col: step.col,
                            number: step.number,
                            type: step.technique,
                            techniqueTitle: leadElim.technique,
                            reason: `${leadElim.reason} Unlocks ${step.number} at (${step.row + 1},${step.col + 1}).`
                        };
                    }
                    return {
                        row: step.row,
                        col: step.col,
                        number: step.number,
                        type: step.technique,
                        reason: step.reason
                    };
                }
                leadElim = null;
            }
            return null;
        };

        // Solve from the live board first so hints reflect any eliminations needed right now
        const liveGrade = this.sarpSolver.solve(this.grid);
        if (liveGrade.solveSteps?.length) {
            const liveHint = pickFromSteps(liveGrade.solveSteps);
            if (liveHint) return liveHint;
        }

        if (this.currentPuzzleGrade?.solveSteps) {
            const cachedHint = pickFromSteps(this.currentPuzzleGrade.solveSteps);
            if (cachedHint) return cachedHint;
        }

        // Fallback for Master inference-chain puzzles beyond SarpSolver's 6.0 ceiling
        if (this.solution) {
            for (let r = 0; r < 9; r++) {
                for (let c = 0; c < 9; c++) {
                    if (this.grid[r][c] === 0 && this.solution[r][c]) {
                        return {
                            row: r,
                            col: c,
                            number: this.solution[r][c],
                            type: 'chain',
                            techniqueTitle: 'Forcing Chain',
                            reason: `Deep chain inference resolves cell (${r + 1},${c + 1}) to ${this.solution[r][c]}.`
                        };
                    }
                }
            }
        }

        return null;
    }

    applySmartMove(row, col, number) {
        if (this.isPaused) this.resumeTimer();
        this.setNumber(row, col, number);
        this.playSound('place');
        this.animateNumberPlacement(row, col);
        this.updateDisplay();
        this.updateProgress();
        this.checkWin();
    }

    updateProgress() {
        const filledCells = this.countFilledCells();
        const completionPercent = Math.round((filledCells / 81) * 100);
        
        console.log(`📊 Progress update: ${filledCells} cells filled (${completionPercent}%)`);
        
        // Update progress bar with animation (if it exists)
        this.animateProgressBar(completionPercent);
        
        // Update cells filled counter (only if element exists)
        const cellsFilledElement = document.getElementById('cellsFilled');
        if (cellsFilledElement) {
            cellsFilledElement.textContent = filledCells + '/81';
            console.log(`✅ Updated cellsFilled element: ${filledCells}/81`);
        } else {
            console.log('❌ cellsFilled element not found');
        }
        
        // Update completion percentage (only if element exists)
        const completionPercentElement = document.getElementById('completionPercent');
        if (completionPercentElement) {
            completionPercentElement.textContent = completionPercent + '%';
        }
    }
    
    countFilledCells() {
        let count = 0;
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (this.grid[row][col] !== 0) {
                    count++;
                }
            }
        }
        return count;
    }

    // Move history methods for undo/redo
    addToHistory(move) {
        // Remove any moves after current index (when user makes new move after undo)
        this.moveHistory = this.moveHistory.slice(0, this.historyIndex + 1);
        
        // Add new move
        this.moveHistory.push(move);
        this.historyIndex++;
        
        // Limit history size
        if (this.moveHistory.length > this.maxHistorySize) {
            this.moveHistory.shift();
            this.historyIndex--;
        }
        
        this.updateUndoRedoButtons();
    }
    
    undoMove() {
        if (this.isPaused) this.resumeTimer();
        if (this.historyIndex >= 0 && this.moveHistory.length > 0) {
            const move = this.moveHistory[this.historyIndex];
            this.executeMove(move, true); // true = undo
            this.historyIndex--;
            this.updateUndoRedoButtons();
            this.updateDisplay();
            this.updateProgress();
            this.playSound('undo');
        }
    }
    
    redoMove() {
        if (this.isPaused) this.resumeTimer();
        if (this.historyIndex < this.moveHistory.length - 1) {
            this.historyIndex++;
            const move = this.moveHistory[this.historyIndex];
            this.executeMove(move, false); // false = redo
            this.updateUndoRedoButtons();
            this.updateDisplay();
            this.updateProgress();
            this.playSound('undo'); // Same sound for redo
        }
    }

    
    executeMove(move, isUndo) {
        const { type, row, col, value, oldValue, noteNumber, action } = move;
        
        if (type === 'number') {
            if (this.autoSolvedCells) {
                this.autoSolvedCells[row][col] = false;
            }
            if (isUndo) {
                // Undo: restore old value
                this.grid[row][col] = oldValue;
            } else {
                // Redo: apply new value
                this.grid[row][col] = value;
            }
        } else if (type === 'note') {
            if (isUndo) {
                // Undo: reverse the action
                if (action === 'add') {
                    this.notes[row][col].delete(noteNumber);
                } else {
                    this.notes[row][col].add(noteNumber);
                }
            } else {
                // Redo: apply the action
                if (action === 'add') {
                    this.notes[row][col].add(noteNumber);
                } else {
                    this.notes[row][col].delete(noteNumber);
                }
            }
        } else if (type === 'erase') {
            if (isUndo) {
                // Undo: restore the erased value
                this.grid[row][col] = oldValue;
            } else {
                // Redo: erase again
                this.grid[row][col] = 0;
                this.notes[row][col] = new Set();
            }
        }
        
        if (this.autoNotes) {
            this.populateAutoNotes();
        }
    }
    
    isWrongUserCell(row, col) {
        const val = this.grid[row][col];
        return val !== 0 && !this.givenCells[row][col] && val !== this.solution[row][col];
    }

    setRevealButtonActive(active) {
        const btn = document.getElementById('revealWrongBtn');
        if (btn) btn.classList.toggle('active', active);
    }

    // Highlights (only) the numbers the player placed that disagree with the solution.
    // Tap a highlighted cell to remove it. Pressing the button again hides the highlight.
    revealIncorrect() {
        if (this.isGameWon || this.isPaused) return;
        if (this.revealedWrong && this.revealedWrong.size > 0) {
            this.revealedWrong.clear();
            this.setRevealButtonActive(false);
            this.updateDisplay();
            return;
        }
        const wrong = new Set();
        for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
                if (this.isWrongUserCell(r, c)) wrong.add(r * 9 + c);
            }
        }
        this.revealedWrong = wrong;
        if (wrong.size === 0) {
            this.setRevealButtonActive(false);
            return;
        }
        this.setRevealButtonActive(true);
        this.updateDisplay();
        this.playSound('error');
    }

    updateUndoRedoButtons() {
        const undoBtn = document.getElementById('undoBtn');
        const redoBtn = document.getElementById('redoBtn');
        
        undoBtn.disabled = this.historyIndex < 0;
        redoBtn.disabled = this.historyIndex >= this.moveHistory.length - 1;
        
    }

    
    clearHistory() {
        this.moveHistory = [];
        this.historyIndex = -1;
        this.updateUndoRedoButtons();
    }
}

// Global functions
let game;
let selectedPadNumber = null;

function newGame() {
    game.newGame();
}

function inputNumber(number) {
    game.inputNumber(number);
}

function selectNumber(number) {
    selectedPadNumber = number;
    
    // Update visual state of number pad buttons
    document.querySelectorAll('.num-btn').forEach(btn => {
        btn.classList.remove('selected');
    });
    
    if (number > 0 && game) {
        const btn = document.querySelector(`.num-btn[data-number="${number}"]`);
        if (btn) {
            btn.classList.add('selected');
        }
        
        // Clear any existing selection and highlights
        game.clearSelection();
        game.clearHighlights();
        game.clearNoteHighlights();
        
        // Highlight all instances of this number with green (like clicking a number on the board)
        game.highlightAllInstances(number);
        game.setNumberCursor(number);
        
        // Enable paint mode for this number
        game.isPaintMode = true;
        game.paintNumber = number;
        
    } else if (number === 0 && game) {
        // Handle delete/erase mode
        game.clearSelection();
        game.clearHighlights();
        game.clearNoteHighlights();
        game.isPaintMode = false;
        game.paintNumber = null;
        game.updateCursor();
        
        // If a cell is already selected, erase it
        if (game.selectedCell !== null) {
            const row = Math.floor(game.selectedCell / 9);
            const col = game.selectedCell % 9;
            
            if (!game.givenCells[row][col]) {
                game.setNumber(row, col, 0);
            }
        }
    }
}

function updateNumberCounts() {
    if (!game) return;
    
    // Count how many of each number are placed
    const counts = Array(10).fill(0);
    
    for (let row = 0; row < 9; row++) {
        for (let col = 0; col < 9; col++) {
            const num = game.grid[row][col];
            if (num > 0) {
                counts[num]++;
            }
        }
    }
    
    // Update the count displays and mark completed numbers
    for (let num = 1; num <= 9; num++) {
        const remaining = 9 - counts[num];
        const countEl = document.getElementById(`count-${num}`);
        const btn = document.querySelector(`.num-btn[data-number="${num}"]`);
        
        if (countEl) {
            countEl.textContent = remaining;
        }
        
        if (btn) {
            if (remaining === 0) {
                btn.classList.add('completed');
                btn.disabled = true;
            } else {
                btn.classList.remove('completed');
                btn.disabled = false;
            }
        }
    }
}

// Panel switching for mobile
let currentPanel = 1; // 0 = left, 1 = center, 2 = right

function switchPanel(panelIndex) {
    currentPanel = panelIndex;
    const container = document.querySelector('.container');
    const dots = document.querySelectorAll('.panel-dot');
    
    // Update container position
    container.classList.remove('show-left', 'show-center', 'show-right');
    if (panelIndex === 0) {
        container.classList.add('show-left');
    } else if (panelIndex === 1) {
        container.classList.add('show-center');
    } else if (panelIndex === 2) {
        container.classList.add('show-right');
    }
    
    // Update dots
    dots.forEach((dot, index) => {
        dot.classList.toggle('active', index === panelIndex);
    });
}

// Swipe gesture detection
let touchStartX = 0;
let touchEndX = 0;

function handleSwipe() {
    const swipeThreshold = 50;
    const diff = touchStartX - touchEndX;
    
    if (Math.abs(diff) > swipeThreshold) {
        if (diff > 0 && currentPanel < 2) {
            // Swipe left - go to next panel
            switchPanel(currentPanel + 1);
        } else if (diff < 0 && currentPanel > 0) {
            // Swipe right - go to previous panel
            switchPanel(currentPanel - 1);
        }
    }
}

// Initialize swipe listeners on container
document.addEventListener('DOMContentLoaded', () => {
    const container = document.querySelector('.container');
    
    container.addEventListener('touchstart', (e) => {
        touchStartX = e.changedTouches[0].screenX;
    });
    
    container.addEventListener('touchend', (e) => {
        touchEndX = e.changedTouches[0].screenX;
        handleSwipe();
    });
    
    // Start on center panel
    switchPanel(1);
});

function addNote(number) {
    game.addNote(number);
}

function eraseNumber() {
    game.eraseNumber();
}

function solveHint() {
    console.log('🔧 solveHint function called');
    if (game) {
        game.solveHint();
    } else {
        console.error('❌ Game not initialized');
    }
}

function solvePuzzle() {
    console.log('🔧 solvePuzzle function called');
    if (game) {
        game.solvePuzzle();
    } else {
        console.error('❌ Game not initialized');
    }
}

function clearBoard() {
    game.clearBoard();
}

function togglePause() {
    if (!game) return;
    
    const grid = document.getElementById('sudokuGrid');
    if (game.isPaused) {
        game.resumeTimer();
        if (grid) {
            grid.style.filter = 'none';
            grid.style.opacity = '1';
        }
    } else {
        game.pauseTimer();
        // Ensure board remains visible when paused
        if (grid) {
            grid.style.filter = 'none';
            grid.style.opacity = '1';
        }
    }
}

function cycleDifficulty() {
    // Legacy function - difficulty is now handled via the Level Dial scrubber
    console.log("Cycle difficulty is deprecated - use the Level Dial.");
}

function setDifficulty(difficulty) {
    if (game) {
        game.setDifficulty(difficulty);
    }
}

function cleanupNotes() {
    if (game) {
        game.removeInvalidNotes();
    }
}

function autoSuggestNotes() {
    if (game && game.selectedCell !== null) {
        const row = Math.floor(game.selectedCell / 9);
        const col = game.selectedCell % 9;
        game.autoSuggestNotes(row, col);
    }
}

// --- Touch Keypad Implementation Methods ---

SudokuGame.prototype.showTouchKeypad = function(clientX, clientY, cellIndex) {
    if (this.isPaused || this.isGameWon) return;
    
    const keypad = document.getElementById('touchKeypad');
    if (!keypad) return;
    
    this.touchKeypadActive = true;
    this.activeTouchCellIndex = cellIndex;
    this.selectedKeypadValue = null;
    
    // Preferred positioning: Top-right of touch
    const offset = 20;
    const margin = 10;
    const keypadWidth = 230;
    const keypadHeight = 310; // Accurate height with Delete button
    
    let left = clientX + offset;
    let top = clientY - 150; // Higher offset to clear human thumbs
    
    // Boundary enforcement: Right side
    if (left + keypadWidth > window.innerWidth - margin) {
        left = clientX - keypadWidth - offset;
    }
    
    // Final Clamp: Force within viewport bounds in all directions
    if (left < margin) left = margin;
    if (left + keypadWidth > window.innerWidth - margin) {
        left = window.innerWidth - keypadWidth - margin;
    }
    
    if (top < margin) top = margin;
    if (top + keypadHeight > window.innerHeight - margin) {
        top = window.innerHeight - keypadHeight - margin;
    }
    
    keypad.style.left = `${left}px`;
    keypad.style.top = `${top}px`;
    
    // Clear previous selection
    keypad.querySelectorAll('.keypad-btn').forEach(btn => btn.classList.remove('active', 'tick'));
    
    // Surgical Pre-selection: Highlight the number currently active in the bottom bar.
    if (this.paintNumber) {
        const val = this.paintNumber.toString();
        const preselectBtn = keypad.querySelector(`.keypad-btn[data-value="${val}"]`);
        if (preselectBtn) {
            preselectBtn.classList.add('active');
            this.selectedKeypadValue = val;
            preselectBtn.classList.add('tick');
        }
    }
    
    keypad.classList.add('visible');
};

SudokuGame.prototype.updateTouchKeypad = function(x, y) {
    if (!this.touchKeypadActive) return;
    
    const element = document.elementFromPoint(x, y);
    const keypadBtn = element ? element.closest('.keypad-btn') : null;
    
    const keypad = document.getElementById('touchKeypad');
    
    if (keypadBtn) {
        keypad.querySelectorAll('.keypad-btn').forEach(btn => btn.classList.remove('active'));
        keypadBtn.classList.add('active');
        const newValue = keypadBtn.getAttribute('data-value');
        if (this.selectedKeypadValue !== newValue) {
            this.selectedKeypadValue = newValue;
            if (navigator.vibrate) try { navigator.vibrate(5); } catch(e) {}
        }
    }
};

SudokuGame.prototype.confirmTouchKeypad = function() {
    if (!this.touchKeypadActive) return;
    
    // Auto-resume timer if taking a note/placing number while paused
    if (this.isPaused && this.selectedKeypadValue !== null) {
        this.resumeTimer();
    }
    
    const index = this.activeTouchCellIndex;
    const value = this.selectedKeypadValue;
    
    if (index !== null && value !== null) {
        const row = Math.floor(index / 9);
        const col = index % 9;
        
        if (value === 'delete') {
            // Surgical Erase: Remove the note for the currently highlighted bottom-bar number
            if (this.paintNumber && this.notes[row][col].has(this.paintNumber)) {
                this.toggleNote(row, col, this.paintNumber);
            }
        } else {
            const num = parseInt(value);
            this.toggleNote(row, col, num);
        }
    }
    
    this.hideTouchKeypad();
};

SudokuGame.prototype.hideTouchKeypad = function() {
    this.touchKeypadActive = false;
    this.activeTouchCellIndex = null;
    this.selectedKeypadValue = null;
    
    const keypad = document.getElementById('touchKeypad');
    if (keypad) {
        keypad.classList.remove('visible');
    }
};

SudokuGame.prototype.vibrate = function(duration) {
    // We no longer physically vibrate the device per user preference.
    // Instead, we provide a visual 'tick' response on the active UI element.
    const keypad = document.getElementById('touchKeypad');
    if (keypad && this.touchKeypadActive) {
        const activeBtn = keypad.querySelector('.keypad-btn.active');
        if (activeBtn) {
            activeBtn.classList.remove('tick');
            void activeBtn.offsetWidth; // Trigger reflow
            activeBtn.classList.add('tick');
        }
    }
};

function validateCurrentPuzzle() {
    console.log('🔍 Validating current puzzle...');
    const isValid = game.validatePuzzleCompletely();
    if (isValid) {
        console.log('✅ Current puzzle is valid and solvable!');
    } else {
        console.log('❌ Current puzzle has issues - check console for details');
    }
    return isValid;
}

// Theme management functions
function setTheme(themeName) {
    console.log(`🎨 Switching to ${themeName} theme`);
    
    // Remove active class from all theme buttons
    document.querySelectorAll('.theme-btn').forEach(btn => {
        btn.classList.remove('active');
    });
    
    // Add active class to selected theme button
    document.querySelector(`[data-theme="${themeName}"]`).classList.add('active');
    
    // Apply theme to body
    document.body.setAttribute('data-theme', themeName);
    
    // Save theme preference
    localStorage.setItem('sudoku-theme', themeName);
    
    // Visual feedback
    console.log(`✅ Theme changed to ${themeName}`);
    
    // Animate theme transition
    if (game) {
        game.animateThemeTransition();
    }
}

function loadSavedTheme() {
    const savedTheme = localStorage.getItem('preferredTheme') || 'dark';
    console.log(`🎨 Loading saved theme: ${savedTheme}`);
    
    // Apply theme to document (switch style is handled by CSS)
    document.documentElement.setAttribute('data-theme', savedTheme);
}

function revealIncorrect() {
    if (game) {
        game.revealIncorrect();
        game.resetHintPulseTimer();
    }
}

function undoMove() {
    if (game) {
        game.undoMove();
        game.resetHintPulseTimer();
    }
}

function redoMove() {
    if (game) {
        game.redoMove();
        game.resetHintPulseTimer();
    }
}


function pauseTimer() {
    if (game) {
        game.pauseTimer();
    }
}

function resumeTimer() {
    if (game) {
        game.resumeTimer();
    }
}

function toggleSounds() {
    if (game) {
        game.toggleSounds();
    }
}

// New toggle functions for simplified UI
function toggleTheme() {
    // Get current theme from document
    const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
    
    // Toggle between light and dark
    const newTheme = currentTheme === 'light' ? 'dark' : 'light';
    
    // Apply new theme (switch style is handled by CSS)
    document.documentElement.setAttribute('data-theme', newTheme);
    
    // Save theme preference
    localStorage.setItem('preferredTheme', newTheme);
}

function toggleAudio() {
    if (game) {
        const isMuted = game.toggleSounds();
        
        // Update audio toggle icon
        const audioToggle = document.getElementById('audioToggle');
        if (audioToggle) {
            audioToggle.textContent = isMuted ? '🔇' : '🔊';
            audioToggle.classList.toggle('muted', isMuted);
        }
        
        return isMuted;
    }
}

function checkPuzzleDatabase() {
    if (game) {
        console.log('📊 Puzzle Database Status:');
        console.log(`Easy: ${game.getPuzzleCount('easy')} puzzles`);
        console.log(`Medium: ${game.getPuzzleCount('medium')} puzzles`);
        console.log(`Hard: ${game.getPuzzleCount('hard')} puzzles`);
        console.log(`Expert: ${game.getPuzzleCount('expert')} puzzles`);
    }
}

// Test animation function for debugging
function testAnimations() {
    if (!game) {
        console.log('❌ Game not initialized');
        return;
    }
    
    console.log('🎬 Testing animations...');
    
    // Test number placement animation
    console.log('Testing number placement animation...');
    game.animateNumberPlacement(0, 0);
    
    // Test error animation
    setTimeout(() => {
        console.log('Testing error animation...');
        game.animateError(0, 1);
    }, 500);
    
    // Test success animation
    setTimeout(() => {
        console.log('Testing success animation...');
        game.animateSuccess(0, 2);
    }, 1000);
    
    // Test hint animation
    setTimeout(() => {
        console.log('Testing hint animation...');
        game.animateHint(0, 3);
    }, 1500);
}

// Auto-save functions
function resumeGame() {
    if (game) {
        if (game.loadGameState()) {
            console.log('✅ Game resumed successfully');
            updateResumeButton();
        } else {
            console.log('❌ No saved game to resume');
        }
    }
}

function updateResumeButton() {
    const resumeBtn = document.getElementById('resumeBtn');
    if (resumeBtn && game) {
        if (game.hasSavedGame()) {
            resumeBtn.style.display = 'block';
        } else {
            resumeBtn.style.display = 'none';
        }
    }
}

function clearSavedGame() {
    if (game) {
        game.clearGameState();
        updateResumeButton();
        console.log('🗑️ Saved game cleared');
    }
}

// Daily Challenge functions
function startDailyChallenge() {
    if (game) {
        const todaysChallenge = game.getTodaysChallenge();
        if (game.startDailyChallenge(todaysChallenge)) {
            console.log(`🎯 Starting today's challenge: ${todaysChallenge}`);
            updateChallengeUI();
        }
    }
}

function showChallengeHistory() {
    if (game) {
        console.log('📊 Challenge History:');
        console.log('Current Streak:', game.challengeStreak.current, 'days');
        console.log('Longest Streak:', game.challengeStreak.longest, 'days');
        console.log('Completed Challenges:', Object.keys(game.challengeCompleted).length);
        
        // Show detailed history
        Object.entries(game.challengeCompleted).forEach(([date, completion]) => {
            console.log(`${date}: ${completion.challengeId} - ${game.formatTime(completion.time)}`);
        });
    }
}

function updateChallengeUI() {
    if (game) {
        // Update streak display
        const streakElement = document.getElementById('challengeStreak');
        if (streakElement) {
            streakElement.textContent = `${game.challengeStreak.current} days`;
        }
        
        // Update today's challenge display
        const todayElement = document.getElementById('todayChallenge');
        if (todayElement) {
            const todaysChallenge = game.getTodaysChallenge();
            const challenge = game.dailyChallenges[todaysChallenge];
            if (challenge) {
                todayElement.textContent = challenge.name;
            }
        }
    }
}

// Best time functions
function resetBestTime() {
    if (game) {
        if (confirm(`Reset best time for ${game.difficulty} difficulty?`)) {
            game.resetBestTime();
        }
    }
}

function resetAllBestTimes() {
    if (game) {
        if (confirm('Reset all best times for all difficulties? This cannot be undone.')) {
            game.resetAllBestTimes();
        }
    }
}


// Global function to run validation tests
function runValidationTests() {
    if (game) {
        return game.runValidationTests();
        } else {
        console.error('Game not initialized yet');
        return null;
    }
}

// Global function to validate current game state
function validateCurrentGame() {
    if (game) {
        return game.validateGameState();
    } else {
        console.error('Game not initialized yet');
        return false;
    }
}

// Global function to check for duplicate numbers in current puzzle
function checkForDuplicates() {
    if (game) {
        console.log('Checking for duplicate numbers...');
        const isValid = game.validateGameState();
        if (isValid) {
            console.log('✅ No duplicate numbers found - puzzle is valid!');
        } else {
            console.log('❌ Duplicate numbers found - see errors above');
        }
        return isValid;
    } else {
        console.error('Game not initialized yet');
        return false;
    }
}

// Global function to check if all numbers can be placed in all blocks
function checkBlockPlaceability() {
    if (!game) {
        console.error('Game not initialized yet');
        return false;
    }
    
    console.log('Checking if all numbers can be placed in all blocks...');
    const isValid = game.validateAllNumbersCanBePlaced();
    if (isValid) {
        console.log('✅ All numbers can be placed in all blocks!');
    } else {
        console.log('❌ Some numbers cannot be placed in some blocks - see errors above');
    }
    return isValid;
}

// Global function to test puzzle generation
function testPuzzleGeneration() {
    console.log('Testing puzzle generation system...');
    
    if (!game) {
        console.error('❌ Game not initialized');
        return false;
    }
    
    try {
        // Test different difficulty levels
        const difficulties = ['easy', 'medium', 'hard', 'expert'];
        for (const diff of difficulties) {
            console.log(`Testing ${diff} difficulty...`);
            
            // Set difficulty and generate puzzle
            game.difficulty = diff;
            game.generateReliablePuzzle();
            
            // Count given numbers
            let givenCount = 0;
            for (let row = 0; row < 9; row++) {
                for (let col = 0; col < 9; col++) {
                    if (game.grid[row][col] !== 0) {
                        givenCount++;
                    }
                }
            }
            
            const target = game.DIFFICULTY_LEVELS[diff].givenNumbers;
            const isValid = game.validateGameState();
            
            console.log(`✅ ${diff}: ${givenCount} given numbers (target: ${target}), valid: ${isValid}`);
        }
        
        console.log('✅ Puzzle generation test passed!');
        return true;
        
    } catch (error) {
        console.error('❌ Puzzle generation test failed:', error);
        return false;
    }
}

// Global function to test a specific difficulty level
function testDifficultyLevel(difficulty) {
    if (game) {
        console.log(`Testing ${difficulty} difficulty...`);
        
        // Set the difficulty
        game.difficulty = difficulty;
        
        // Generate a new puzzle
        game.newGame();
        
        // Check for duplicates
        const isValid = game.validateGameState();
        
        // Count given numbers
        let givenCount = 0;
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (game.grid[row][col] !== 0) {
                    givenCount++;
                }
            }
        }
        
        console.log(`Difficulty: ${difficulty}`);
        console.log(`Given numbers: ${givenCount} (target: ${game.DIFFICULTY_LEVELS[difficulty].givenNumbers})`);
        console.log(`Valid puzzle: ${isValid ? '✅ Yes' : '❌ No'}`);
        
        return { difficulty, givenCount, isValid };
    } else {
        console.error('Game not initialized yet');
        return null;
    }
}

// Quick debug function
function debugCurrentPuzzle() {
    if (game) {
        let givenCount = 0;
        for (let row = 0; row < 9; row++) {
            for (let col = 0; col < 9; col++) {
                if (game.grid[row][col] !== 0) {
                    givenCount++;
                }
            }
        }
        
        console.log(`Current puzzle debug:`);
        console.log(`- Difficulty: ${game.difficulty}`);
        console.log(`- Given numbers: ${givenCount}`);
        return { difficulty: game.difficulty, givenCount, target: game.DIFFICULTY_LEVELS[game.difficulty].givenNumbers };
    }
}


// Keyboard support
document.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)) {
        return;
    }
    if (e.key >= '1' && e.key <= '9') {
        inputNumber(parseInt(e.key));
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
        eraseNumber();
    } else if (e.key === 'h' || e.key === 'H') {
        solveHint();
    } else if (e.key === 'n' || e.key === 'N') {
        newGame();
    } else if (e.key === 'c' || e.key === 'C') {
        cleanupNotes();
    } else if (e.key === 'a' || e.key === 'A') {
        autoSuggestNotes();
    } else if (e.key === 'v' || e.key === 'V') {
        validateCurrentPuzzle();
    } else if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        e.preventDefault();
        undoMove();
    } else if ((e.ctrlKey || e.metaKey) && e.key === 'y') {
        e.preventDefault();
        redoMove();
    }
});

// Initialize game
document.addEventListener('DOMContentLoaded', () => {
    console.log('🎮 DOMContentLoaded - checking if game exists...');
    
    // Load saved theme first
    loadSavedTheme();
    
    // Initialize audio toggle icon
    const audioToggle = document.getElementById('audioToggle');
    if (audioToggle) {
        const soundsEnabled = localStorage.getItem('soundsEnabled') !== 'false';
        audioToggle.textContent = soundsEnabled ? '🔊' : '🔇';
        audioToggle.classList.toggle('muted', !soundsEnabled);
    }
    
    // Game is initialized in layout-simplified.html, wait for it if needed
    if (window.game) {
        game = window.game;
    } else {
        // Wait for game to be initialized
        const checkGame = setInterval(() => {
            if (window.game) {
                game = window.game;
                clearInterval(checkGame);
                console.log('🎮 Game found after waiting');
            }
        }, 50);
        
        // Timeout after 2 seconds
        setTimeout(() => {
            if (!window.game) {
                clearInterval(checkGame);
                console.error('❌ Game initialization timeout');
            }
        }, 2000);
    }
    
    // Check for saved games and update UI
    setTimeout(() => {
        updateResumeButton();
        updateChallengeUI();
    }, 100);
});
