const { Schema, model } = require('mongoose');
const candidate = new Schema({
  artist: { type: String, required: true, maxlength: 80 },
  cover: { type: String, default: '' },
  plays: { type: Number, default: 0 }
}, { _id: false });
const contestSchema = new Schema({
  title: { type: String, required: true, maxlength: 100 },
  description: { type: String, maxlength: 500, default: '' },
  status: { type: String, enum: ['draft', 'active', 'closed'], default: 'draft' },
  candidates: { type: [candidate], default: [] },
  endsAt: { type: Date },
  winner: { type: String, default: '' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });
const voteSchema = new Schema({
  contest: { type: Schema.Types.ObjectId, ref: 'Contest', required: true, index: true },
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  artist: { type: String, required: true, maxlength: 80 }
}, { timestamps: true });
voteSchema.index({ contest: 1, user: 1 }, { unique: true });
module.exports = {
  Contest: model('Contest', contestSchema),
  Vote: model('Vote', voteSchema)
};
